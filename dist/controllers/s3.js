"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deployOnAkinoCurateDomain = exports.deploySite = exports.listAWSRegions = exports.listS3Buckets = void 0;
const aws_sdk_1 = __importDefault(require("aws-sdk"));
const client_s3_1 = require("@aws-sdk/client-s3");
const client_ec2_1 = require("@aws-sdk/client-ec2");
const axios_1 = __importDefault(require("axios"));
const crypto_js_1 = __importDefault(require("crypto-js"));
const chatUtils_1 = require("../utils/chatUtils");
const project_model_1 = require("../models/project.model");
const cloudfront = new aws_sdk_1.default.CloudFront();
const acm = new aws_sdk_1.default.ACM();
const SECRET_KEY = process.env.ENCRYPTION_SECRET || "default_secret_key";
const delay = (ms) => new Promise((res) => setTimeout(res, ms));
const decrypt = (encrypted) => {
    try {
        const bytes = crypto_js_1.default.AES.decrypt(encrypted, SECRET_KEY);
        const decrypted = bytes.toString(crypto_js_1.default.enc.Utf8);
        if (!decrypted) {
            throw new Error("Decryption returned empty string");
        }
        return decrypted;
    }
    catch (error) {
        console.error("❌ [decrypt] Failed", error);
        throw new Error("Failed to decrypt credentials");
    }
};
const listS3Buckets = async (req, res) => {
    const { accessKey, secret, region } = req.body;
    if (!accessKey || !secret || !region) {
        console.warn("⚠️ Missing S3 credentials or region in request body.");
        res
            .status(400)
            .json({ error: "Access key, secret, and region are required" });
        return;
    }
    try {
        const s3Client = new client_s3_1.S3Client({
            region,
            credentials: { accessKeyId: accessKey, secretAccessKey: secret },
        });
        const response = await s3Client.send(new client_s3_1.ListBucketsCommand({}));
        res.status(200).json(response.Buckets);
    }
    catch (error) {
        console.error("❌ [listS3Buckets] Failed to list buckets:", error);
        res.status(500).json({ error: "Failed to list S3 buckets" });
    }
};
exports.listS3Buckets = listS3Buckets;
const listAWSRegions = async (_req, res) => {
    try {
        const ec2Client = new client_ec2_1.EC2Client({ region: process.env.AWS_REGION });
        const response = await ec2Client.send(new client_ec2_1.DescribeRegionsCommand({}));
        const regions = response.Regions?.map((r) => r.RegionName) || [];
        res.status(200).json(regions);
    }
    catch (error) {
        console.error("❌ [listAWSRegions] Failed to fetch AWS regions:", error);
        res.status(500).json({ error: `Failed to fetch AWS regions: ${error}` });
    }
};
exports.listAWSRegions = listAWSRegions;
const deploySite = async (req, res) => {
    const { domain, subdomain, cloudFrontDomain, GODADDY_KEY, GODADDY_SECRET, projectId, } = req.body;
    if (!domain || !subdomain || !cloudFrontDomain) {
        console.warn("⚠️ Missing required deploySite param: Domain, subdomain, and CloudFront URL");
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
        const validationRecord = await getCertificateValidationRecord(certificateArn);
        console.log(`📜 [deploySite] Validation Record: ${validationRecord.Name} -> ${validationRecord.Value}`);
        // 3. Update GoDaddy DNS for validation
        await updateGoDaddyDNS(domain, validationRecord.Name.replace(`.${domain}.`, ""), validationRecord.Value, decrypt(GODADDY_KEY), decrypt(GODADDY_SECRET));
        console.log(`✅ [deploySite] DNS record added for SSL validation.`);
        // 4. Wait for certificate to be ISSUED
        await waitForCertificate(domain, certificateArn, GODADDY_KEY, GODADDY_SECRET);
        // 5. Configure CloudFront alias
        const distribution = await configureCloudFrontAlias(fullDomain, certificateArn, cloudFrontDomain);
        console.log(`🌐 [deploySite] CloudFront Distribution: ${distribution.DomainName}`);
        // 6. Point domain to CloudFront
        await updateGoDaddyDNS(domain, subdomain, distribution.DomainName, decrypt(GODADDY_KEY), decrypt(GODADDY_SECRET));
        console.log(`📌 [deploySite] Subdomain DNS updated to ${distribution.DomainName}`);
        const userMsg = {
            role: "user",
            content: `Please deploy this website on ${fullDomain}`,
        };
        const assistantMsg = {
            role: "assistant",
            content: `Website deployed successfully.`,
            deployedDomainUrl: fullDomain,
        };
        await (0, chatUtils_1.saveChatMessage)(projectId, userMsg, "", [], []);
        await (0, chatUtils_1.saveChatMessage)(projectId, assistantMsg, "", [], []);
        await project_model_1.ProjectModel.findByIdAndUpdate(projectId, {
            deployedDomainUrl: fullDomain,
        });
        res.json({
            success: true,
            sslStatus: "ISSUED",
            cloudFrontUrl: distribution.DomainName,
            cnameTarget: `${fullDomain}`,
        });
        console.log(`✅ [deploySite] Deployment completed for ${fullDomain}`);
    }
    catch (error) {
        console.error("❌ [deploySite] Deployment failed:", error);
        res
            .status(500)
            .json({ error: "Deployment failed", details: error.message || error });
    }
};
exports.deploySite = deploySite;
const deployOnAkinoCurateDomain = async (req, res) => {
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
        const validationRecord = await getCertificateValidationRecord(certificateArn);
        console.log(`📜 [deploySite] Validation Record: ${validationRecord.Name} -> ${validationRecord.Value}`);
        // 3. Update GoDaddy DNS for validation
        await updateGoDaddyDNS(domain, validationRecord.Name.replace(`.${domain}.`, ""), validationRecord.Value, process.env.GODADDY_KEY || "", process.env.GODADDY_SECRET || "");
        console.log(`✅ [deploySite] DNS record added for SSL validation.`);
        // 4. Wait for certificate to be ISSUED
        await waitForCertificate(domain, certificateArn, process.env.GODADDY_KEY || "", process.env.GODADDY_SECRET || "");
        // 5. Configure CloudFront alias
        const distribution = await configureCloudFrontAlias(fullDomain, certificateArn, cloudfrontUrl);
        console.log(`🌐 [deploySite] CloudFront Distribution: ${distribution.DomainName}`);
        // 6. Point domain to CloudFront
        await updateGoDaddyDNS(domain, projectId, distribution.DomainName, process.env.GODADDY_KEY || "", process.env.GODADDY_SECRET || "");
        console.log(`📌 [deploySite] Subdomain DNS updated to ${distribution.DomainName}`);
        const userMsg = {
            role: "user",
            content: `Please deploy this website on ${fullDomain}`,
        };
        const assistantMsg = {
            role: "assistant",
            content: `Website deployed successfully.`,
            deployedCurateUrl: fullDomain,
        };
        await (0, chatUtils_1.saveChatMessage)(projectId, userMsg, "", [], []);
        await (0, chatUtils_1.saveChatMessage)(projectId, assistantMsg, "", [], []);
        await project_model_1.ProjectModel.findByIdAndUpdate(projectId, {
            deployedCurateUrl: fullDomain,
        });
        res.json({
            success: true,
            sslStatus: "ISSUED",
            cloudFrontUrl: distribution.DomainName,
            cnameTarget: `${fullDomain}`,
        });
        console.log(`✅ [deploySite] Deployment completed for ${fullDomain}`);
    }
    catch (error) {
        console.error("❌ [deploySite] Deployment failed:", error);
        res
            .status(500)
            .json({ error: "Deployment failed", details: error.message || error });
    }
};
exports.deployOnAkinoCurateDomain = deployOnAkinoCurateDomain;
async function getOrCreateCertificate(domain) {
    const { CertificateSummaryList } = await acm.listCertificates({}).promise();
    const existing = CertificateSummaryList?.find((cert) => cert.DomainName === domain);
    if (existing?.CertificateArn) {
        console.log(`[getOrCreateCertificate] Using existing certificate for ${domain}`);
        return existing.CertificateArn;
    }
    console.warn(`📢 [getOrCreateCertificate] No certificate found. Requesting new one.`);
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
async function getCertificateValidationRecord(certificateArn) {
    console.log(`🔍 [getCertificateValidationRecord] Waiting for validation record...`);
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
async function waitForCertificate(domain, certificateArn, GODADDY_KEY, GODADDY_SECRET) {
    console.log(`⏳ [waitForCertificate] Waiting up to 20 attempts for ${domain}`);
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
            const newValidationRecord = await getCertificateValidationRecord(newCert.CertificateArn);
            await updateGoDaddyDNS(domain, newValidationRecord.Name.replace(`.${domain}.`, ""), newValidationRecord.Value, decrypt(GODADDY_KEY), decrypt(GODADDY_SECRET));
            return await waitForCertificate(domain, newCert.CertificateArn, GODADDY_KEY, GODADDY_SECRET);
        }
        await delay(5000);
    }
    throw new Error("Certificate validation timed out.");
}
async function findDistributionByAlias(alias) {
    console.log(`🔍 [findDistributionByAlias] Searching for alias ${alias}`);
    let Marker;
    do {
        const data = await cloudfront.listDistributions({ Marker }).promise();
        const found = data.DistributionList?.Items?.find((d) => d.Aliases?.Items?.includes(alias));
        if (found) {
            return found;
        }
        Marker = data.DistributionList?.NextMarker;
    } while (Marker);
    return undefined;
}
async function configureCloudFrontAlias(fullDomain, certificateArn, cloudFrontDomain) {
    const existing = await findDistributionByAlias(fullDomain);
    if (existing?.DomainName) {
        console.log(`Reusing existing CloudFront distribution: ${existing.DomainName}`);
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
    const params = {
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
            Comment: `${fullDomain} (Created by Curate 2.0)`,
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
        return { DomainName: result.Distribution.DomainName };
    }
    catch (error) {
        if (error.code === "CNAMEAlreadyExists") {
            console.warn(`⚠️ CNAME conflict for ${fullDomain}, retrying in 10s...`);
            await delay(10000);
            const fallback = await findDistributionByAlias(fullDomain);
            return { DomainName: fallback?.DomainName || cloudFrontDomain };
        }
        throw error;
    }
}
async function updateGoDaddyDNS(domain, recordName, recordValue, godaddyKey, godaddySecret) {
    console.log(`📝 [updateGoDaddyDNS] Updating DNS: ${recordName}.${domain} -> ${recordValue}`);
    const url = `https://api.godaddy.com/v1/domains/${domain}/records/CNAME/${recordName}`;
    const headers = {
        Authorization: `sso-key ${godaddyKey}:${godaddySecret}`,
        "Content-Type": "application/json",
    };
    await axios_1.default.put(url, [{ data: recordValue, ttl: 600 }], { headers });
}
