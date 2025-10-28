import { Request, Response } from "express";
import AWS from "aws-sdk";
import { S3Client, ListBucketsCommand } from "@aws-sdk/client-s3";
import { EC2Client, DescribeRegionsCommand } from "@aws-sdk/client-ec2";
import axios from "axios";
import CryptoJS from "crypto-js";
import { saveChatMessage } from "../utils/chatUtils";
import { ProjectModel } from "../models/project.model";
import {
  invalidateCloudFrontCache,
  waitForCloudFront,
} from "../utils/geminiGenerator";

const cloudfront = new AWS.CloudFront();
const acm = new AWS.ACM();
const SECRET_KEY = process.env.ENCRYPTION_SECRET || "default_secret_key";

interface CloudFrontDistribution {
  DomainName: string;
}

interface CertificateValidationRecord {
  Name: string;
  Value: string;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  deployedDomainUrl?: string;
  deployedCurateUrl?: string;
}

const delay = (ms: number) => new Promise((res) => setTimeout(res, ms));

const decrypt = (encrypted: string): string => {
  try {
    const bytes = CryptoJS.AES.decrypt(encrypted, SECRET_KEY);
    const decrypted = bytes.toString(CryptoJS.enc.Utf8);
    if (!decrypted) {
      throw new Error("Decryption returned empty string");
    }
    return decrypted;
  } catch (error) {
    console.error("❌ [decrypt] Failed", error);
    throw new Error("Failed to decrypt credentials");
  }
};

export const listS3Buckets = async (
  req: Request,
  res: Response
): Promise<void> => {
  const { accessKey, secret, region } = req.body;
  if (!accessKey || !secret || !region) {
    console.warn("⚠️ Missing S3 credentials or region in request body.");
    res
      .status(400)
      .json({ error: "Access key, secret, and region are required" });
    return;
  }

  try {
    const s3Client = new S3Client({
      region,
      credentials: { accessKeyId: accessKey, secretAccessKey: secret },
    });
    const response = await s3Client.send(new ListBucketsCommand({}));

    res.status(200).json(response.Buckets);
  } catch (error) {
    console.error("❌ [listS3Buckets] Failed to list buckets:", error);
    res.status(500).json({ error: "Failed to list S3 buckets" });
  }
};

export const listAWSRegions = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const ec2Client = new EC2Client({ region: process.env.AWS_REGION });
    const response = await ec2Client.send(new DescribeRegionsCommand({}));
    const regions = response.Regions?.map((r) => r.RegionName!) || [];

    res.status(200).json(regions);
  } catch (error) {
    console.error("❌ [listAWSRegions] Failed to fetch AWS regions:", error);
    res.status(500).json({ error: `Failed to fetch AWS regions: ${error}` });
  }
};

export const deploySite = async (
  req: Request,
  res: Response
): Promise<void> => {
  const {
    domain,
    subdomain,
    cloudFrontDomain,
    GODADDY_KEY,
    GODADDY_SECRET,
    projectId,
  } = req.body;
  if (!domain || !subdomain || !cloudFrontDomain) {
    console.warn(
      "⚠️ Missing required deploySite param: Domain, subdomain, and CloudFront URL"
    );
    res
      .status(400)
      .json({ error: "Domain, subdomain, and CloudFront URL are required" });
    return;
  }

  const wildcardDomain = `*.${domain}`;
  const fullDomain = `${subdomain}.${domain}`;
  console.log(`🚀 [deploySite] Starting deployment for: ${fullDomain}`);
  console.log(`📄 Provided CloudFront URL: ${cloudFrontDomain}`);

  try {
    // 1. Get or create wildcard certificate
    const certificateArn = await getOrCreateCertificate(wildcardDomain);
    console.log(`🔑 [deploySite] CertificateArn: ${certificateArn}`);

    // 2. Get validation record
    const validationRecord = await getCertificateValidationRecord(
      certificateArn
    );
    console.log(
      `📜 [deploySite] Validation Record: ${validationRecord.Name} -> ${validationRecord.Value}`
    );

    // 3. Update GoDaddy DNS for validation
    await updateGoDaddyDNS(
      domain,
      validationRecord.Name.replace(`.${domain}.`, ""),
      validationRecord.Value,
      decrypt(GODADDY_KEY),
      decrypt(GODADDY_SECRET)
    );
    console.log(`✅ [deploySite] DNS record added for SSL validation.`);

    // 4. Wait for certificate to be ISSUED
    await waitForCertificate(
      domain,
      certificateArn,
      GODADDY_KEY,
      GODADDY_SECRET
    );

    // 5. Configure CloudFront alias
    const distribution = await configureCloudFrontAlias(
      projectId,
      fullDomain,
      certificateArn,
      cloudFrontDomain
    );
    console.log(
      `🌐 [deploySite] CloudFront Distribution: ${distribution.DomainName}`
    );

    // 6. Point domain to CloudFront
    await updateGoDaddyDNS(
      domain,
      subdomain,
      distribution.DomainName,
      decrypt(GODADDY_KEY),
      decrypt(GODADDY_SECRET)
    );
    console.log(
      `📌 [deploySite] Subdomain DNS updated to ${distribution.DomainName}`
    );

    const userMsg: ChatMessage = {
      role: "user",
      content: `Please deploy this website on ${fullDomain}`,
    };
    const assistantMsg: ChatMessage = {
      role: "assistant",
      content: `Website deployed successfully.`,
      deployedDomainUrl: fullDomain,
    };
    await saveChatMessage(projectId, userMsg, "", [], []);
    await saveChatMessage(projectId, assistantMsg, "", [], []);

    await ProjectModel.findByIdAndUpdate(
      projectId,
      {
        deployedDomainUrl: fullDomain,
        status: "Deployed",
      },
      { new: true, runValidators: true }
    );

    await waitForCloudFront(projectId, `https://${fullDomain}`, {
      totalTimeoutMs: 300_000, // overall max wait ~300s
      intervalMs: 6_000, // poll every 6s
      perCheckTimeoutMs: 4_000, // each probe has its own timeout
    });

    res.json({
      success: true,
      sslStatus: "ISSUED",
      cloudFrontUrl: distribution.DomainName,
      cnameTarget: `${fullDomain}`,
    });

    console.log(`✅ [deploySite] Deployment completed for ${fullDomain}`);
  } catch (error: any) {
    console.error("❌ [deploySite] Deployment failed:", error);
    res
      .status(500)
      .json({ error: "Deployment failed", details: error.message || error });
  }
};

export const deployOnAkinoCurateDomain = async (
  req: Request,
  res: Response
): Promise<void> => {
  let { projectId, cloudfrontUrl } = req.body;
  cloudfrontUrl = cloudfrontUrl.replace(/^https?:\/\//, "");

  if (!cloudfrontUrl) {
    console.warn("⚠️ Missing required params: projectId and cloudfrontUrl");
    res
      .status(400)
      .json({ error: "Project Id and CloudFront URL is required" });
    return;
  }

  const domain = "akinocurate.com";
  const wildcardDomain = `*.${domain}`;
  const fullDomain = `${projectId}.${domain}`;
  console.log(`🚀 [deploySite] Starting deployment for: ${fullDomain}`);
  console.log(`📄 Provided CloudFront URL: ${cloudfrontUrl}`);

  try {
    // 1. Get or create wildcard certificate
    const certificateArn = await getOrCreateCertificate(wildcardDomain);
    console.log(`🔑 [deploySite] CertificateArn: ${certificateArn}`);

    // 2. Get validation record
    const validationRecord = await getCertificateValidationRecord(
      certificateArn
    );
    console.log(
      `📜 [deploySite] Validation Record: ${validationRecord.Name} -> ${validationRecord.Value}`
    );

    // 3. Update GoDaddy DNS for validation
    await updateGoDaddyDNS(
      domain,
      validationRecord.Name.replace(`.${domain}.`, ""),
      validationRecord.Value,
      process.env.GODADDY_KEY || "",
      process.env.GODADDY_SECRET || ""
    );
    console.log(`✅ [deploySite] DNS record added for SSL validation.`);

    // 4. Wait for certificate to be ISSUED
    await waitForCertificate(
      domain,
      certificateArn,
      process.env.GODADDY_KEY || "",
      process.env.GODADDY_SECRET || ""
    );

    // 5. Configure CloudFront alias
    const distribution = await configureCloudFrontAlias(
      projectId,
      fullDomain,
      certificateArn,
      cloudfrontUrl
    );
    console.log(
      `🌐 [deploySite] CloudFront Distribution: ${distribution.DomainName}`
    );

    // 6. Point domain to CloudFront
    await updateGoDaddyDNS(
      domain,
      projectId,
      distribution.DomainName,
      process.env.GODADDY_KEY || "",
      process.env.GODADDY_SECRET || ""
    );
    console.log(
      `📌 [deploySite] Subdomain DNS updated to ${distribution.DomainName}`
    );

    const userMsg: ChatMessage = {
      role: "user",
      content: `Please deploy this website on ${fullDomain}`,
    };
    const assistantMsg: ChatMessage = {
      role: "assistant",
      content: `Website deployed successfully.`,
      deployedCurateUrl: fullDomain,
    };
    await saveChatMessage(projectId, userMsg, "", [], []);
    await saveChatMessage(projectId, assistantMsg, "", [], []);

    await ProjectModel.findByIdAndUpdate(
      projectId,
      {
        deployedCurateUrl: fullDomain,
        status: "Deployed",
      },
      { new: true, runValidators: true }
    );

    res.json({
      success: true,
      sslStatus: "ISSUED",
      cloudFrontUrl: distribution.DomainName,
      cnameTarget: `${fullDomain}`,
    });

    console.log(`✅ [deploySite] Deployment completed for ${fullDomain}`);
  } catch (error: any) {
    console.error("❌ [deploySite] Deployment failed:", error);
    res
      .status(500)
      .json({ error: "Deployment failed", details: error.message || error });
  }
};

async function getOrCreateCertificate(domain: string): Promise<string> {
  const { CertificateSummaryList } = await acm.listCertificates({}).promise();
  const existing = CertificateSummaryList?.find(
    (cert) => cert.DomainName === domain
  );

  if (existing?.CertificateArn) {
    console.log(
      `[getOrCreateCertificate] Using existing certificate for ${domain}`
    );
    return existing.CertificateArn;
  }

  console.warn(
    `📢 [getOrCreateCertificate] No certificate found. Requesting new one.`
  );
  const certResponse = await acm
    .requestCertificate({
      DomainName: domain,
      ValidationMethod: "DNS",
      SubjectAlternativeNames: [domain],
    })
    .promise();

  if (!certResponse.CertificateArn) {
    throw new Error("Certificate ARN not returned");
  }
  return certResponse.CertificateArn;
}

async function getCertificateValidationRecord(
  certificateArn: string
): Promise<CertificateValidationRecord> {
  console.log(
    `🔍 [getCertificateValidationRecord] Waiting for validation record...`
  );
  for (let i = 0; i < 10; i++) {
    const { Certificate } = await acm
      .describeCertificate({ CertificateArn: certificateArn })
      .promise();

    const record = Certificate?.DomainValidationOptions?.[0]?.ResourceRecord;
    if (record) {
      return record;
    }

    console.log(`[${i + 1}/10] Validation record not ready, retrying...`);
    await delay(5000);
  }
  throw new Error("DNS validation record not ready");
}

async function waitForCertificate(
  domain: string,
  certificateArn: string,
  GODADDY_KEY: string,
  GODADDY_SECRET: string
): Promise<void> {
  console.log(
    `⏳ [waitForCertificate] Waiting up to 20 attempts for ${domain}`
  );
  const wildcardDomain = `*.${domain}`;

  for (let i = 1; i <= 20; i++) {
    const { Certificate } = await acm
      .describeCertificate({ CertificateArn: certificateArn })
      .promise();
    const status = Certificate?.Status;
    console.log(`[${i}/20] Certificate status: ${status}`);

    if (status === "ISSUED") {
      return;
    }

    if (status === "FAILED" || status === "VALIDATION_TIMED_OUT") {
      console.warn("⚠️ Certificate validation failed, retrying process...");
      await acm
        .deleteCertificate({ CertificateArn: certificateArn })
        .promise()
        .catch(console.error);

      const newCert = await acm
        .requestCertificate({
          DomainName: wildcardDomain,
          ValidationMethod: "DNS",
          SubjectAlternativeNames: [domain, wildcardDomain],
        })
        .promise();

      if (!newCert.CertificateArn) {
        throw new Error("Failed to request new certificate");
      }

      const newValidationRecord = await getCertificateValidationRecord(
        newCert.CertificateArn
      );
      await updateGoDaddyDNS(
        domain,
        newValidationRecord.Name.replace(`.${domain}.`, ""),
        newValidationRecord.Value,
        decrypt(GODADDY_KEY),
        decrypt(GODADDY_SECRET)
      );

      return await waitForCertificate(
        domain,
        newCert.CertificateArn,
        GODADDY_KEY,
        GODADDY_SECRET
      );
    }

    await delay(5000);
  }
  throw new Error("Certificate validation timed out.");
}

async function findDistributionByAlias(alias: string) {
  console.log(`🔍 [findDistributionByAlias] Searching for alias ${alias}`);
  let Marker: string | undefined;
  do {
    const data = await cloudfront.listDistributions({ Marker }).promise();
    const found = data.DistributionList?.Items?.find((d) =>
      d.Aliases?.Items?.includes(alias)
    );
    if (found) {
      return found;
    }
    Marker = data.DistributionList?.NextMarker;
  } while (Marker);
  return undefined;
}

async function configureCloudFrontAlias(
  projectId: string,
  fullDomain: string,
  certificateArn: string,
  cloudFrontDomain: string
): Promise<CloudFrontDistribution> {
  const existing = await findDistributionByAlias(fullDomain);
  // console.log("Existing distribution for alias:", existing);

  if (existing?.DomainName) {
    console.log(
      `Reusing existing CloudFront distribution: ${existing.DomainName}`
    );
    await invalidateCloudFrontCache(existing.DomainName || "");
    return { DomainName: existing.DomainName };
  }

  const isS3Website = cloudFrontDomain.includes("s3-website");
  const originConfig = {
    CustomOriginConfig: {
      HTTPPort: 80,
      HTTPSPort: 443,
      OriginProtocolPolicy: isS3Website ? "http-only" : "https-only",
      OriginSslProtocols: { Quantity: 1, Items: ["TLSv1.2"] },
    },
  };

  const params: AWS.CloudFront.CreateDistributionRequest = {
    DistributionConfig: {
      CallerReference: `${Date.now()}`,
      Aliases: { Quantity: 1, Items: [fullDomain] },
      Origins: {
        Quantity: 1,
        Items: [
          {
            Id: "Custom-Origin",
            DomainName: cloudFrontDomain,
            ...originConfig,
          },
        ],
      },
      DefaultCacheBehavior: {
        TargetOriginId: "Custom-Origin",
        ViewerProtocolPolicy: "redirect-to-https",
        AllowedMethods: {
          Quantity: 2,
          Items: ["GET", "HEAD"],
          CachedMethods: { Quantity: 2, Items: ["GET", "HEAD"] },
        },
        Compress: true,
        ForwardedValues: { QueryString: false, Cookies: { Forward: "none" } },
        MinTTL: 0,
        DefaultTTL: 86400,
        MaxTTL: 31536000,
      },
      ViewerCertificate: {
        ACMCertificateArn: certificateArn,
        SSLSupportMethod: "sni-only",
        MinimumProtocolVersion: "TLSv1.2_2021",
      },
      Enabled: true,
      PriceClass: "PriceClass_100",
      Comment: `${projectId} (Created by Curate 2.0 | dev)`,
      DefaultRootObject: "index.html",
      HttpVersion: "http2",
      IsIPV6Enabled: true,
    },
  };

  try {
    const result = await cloudfront.createDistribution(params).promise();
    if (!result.Distribution?.DomainName) {
      throw new Error("Failed to create CloudFront distribution");
    }
    console.log(
      `[configureCloudFrontAlias] Distribution created: ${result.Distribution.DomainName}`
    );

    return { DomainName: result.Distribution.DomainName };
  } catch (error: any) {
    if (error.code === "CNAMEAlreadyExists") {
      console.warn(`⚠️ CNAME conflict for ${fullDomain}, retrying in 10s...`);
      await delay(10000);
      const fallback = await findDistributionByAlias(fullDomain);
      return { DomainName: fallback?.DomainName || cloudFrontDomain };
    }
    throw error;
  }
}

async function updateGoDaddyDNS(
  domain: string,
  recordName: string,
  recordValue: string,
  godaddyKey: string,
  godaddySecret: string
): Promise<void> {
  console.log(
    `📝 [updateGoDaddyDNS] Updating DNS: ${recordName}.${domain} -> ${recordValue}`
  );
  const url = `https://api.godaddy.com/v1/domains/${domain}/records/CNAME/${recordName}`;
  const headers = {
    Authorization: `sso-key ${godaddyKey}:${godaddySecret}`,
    "Content-Type": "application/json",
  };
  await axios.put(url, [{ data: recordValue, ttl: 600 }], { headers });
}
