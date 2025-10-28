// src/utils/cmsStorage.ts
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Readable } from "stream";
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";

const s3 = new S3Client({ region: process.env.AWS_REGION });
const cf = new CloudFrontClient({ region: process.env.AWS_REGION });
const BUCKET = process.env.S3_TEMP_BUCKET_NAME!;
const CF_DIST_ID = process.env.CLOUDFRONT_DISTRIBUTION_ID!;

export async function s3GetJson(key: string): Promise<any> {
  const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const body = await streamToString(obj.Body as Readable);
  return JSON.parse(body || "{}");
}

export async function s3PutJson(key: string, data: any): Promise<void> {
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: Buffer.from(JSON.stringify(data, null, 2)),
    ContentType: "application/json"
  }));
}

export async function listKeys(prefix: string): Promise<string[]> {
  const out: string[] = [];
  let token: string | undefined;
  do {
    const resp = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: token }));
    (resp.Contents || []).forEach(o => o.Key && out.push(o.Key));
    token = resp.IsTruncated ? resp.NextContinuationToken : undefined;
  } while (token);
  return out;
}

export async function getPresignedPutUrl(key: string, contentType: string) {
  const cmd = new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType });
  const uploadUrl = await getSignedUrl(s3, cmd, { expiresIn: 60 * 5 });
  return uploadUrl;
}

export async function invalidateCloudFront(paths: string[]) {
  if (!CF_DIST_ID) return;
  const now = Date.now().toString();
  await cf.send(new CreateInvalidationCommand({
    DistributionId: CF_DIST_ID,
    InvalidationBatch: {
      CallerReference: `cms-${now}`,
      Paths: { Quantity: paths.length, Items: paths }
    }
  }));
}

function streamToString(stream: Readable): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: any[] = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("error", reject);
    stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
  });
}
