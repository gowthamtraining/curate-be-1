import fs from "fs";
import path from "path";
import { z } from "zod";
import { Request, Response } from "express";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { uploadDirectoryToS3 } from "../utils/websiteGenerator"; // reuse yours
import { invalidateCloudFront, findDistributionByS3Origin } from "../utils/websiteGenerator"; // reuse yours

// ---------- config ----------
const ROOT = path.join(process.cwd(), "generated");
const s3 = new S3Client({
  region: process.env.AWS_REGION!,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});
const BUCKET = process.env.S3_TEMP_BUCKET_NAME || process.env.AWS_S3_BUCKET || "";
if (!BUCKET) console.warn("[cms] S3 bucket not configured");

// ---------- schemas ----------
const CmsField = z.union([z.string(), z.number(), z.boolean(), z.null(), z.any()]);
const CmsSection = z.object({
  key: z.string(),
  type: z.enum(["text","richtext","image","json","list"]),
  label: z.string().optional(),
  value: CmsField.optional(),
  items: z.array(z.any()).optional(),
  alt: z.string().optional(),
});
const PageJson = z.object({
  slug: z.string(),
  title: z.string(),
  meta: z.record(z.any()).optional(),
  sections: z.array(CmsSection),
});

function projectCmsDir(projectId: string) {
  return path.join(ROOT, projectId, "cms");
}
function pagesDir(projectId: string) {
  return path.join(projectCmsDir(projectId), "pages");
}
function collectionsDir(projectId: string) {
  return path.join(projectCmsDir(projectId), "collections");
}
function ensureDirs(projectId: string) {
  fs.mkdirSync(pagesDir(projectId), { recursive: true });
  fs.mkdirSync(collectionsDir(projectId), { recursive: true });
}

// ---------- helpers ----------
function readJsonSafe(fp: string) {
  return JSON.parse(fs.readFileSync(fp, "utf8"));
}
function writeJsonPretty(fp: string, obj: unknown) {
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(obj, null, 2), "utf8");
}

// ---------- pages ----------
export async function listPages(req: Request, res: Response) {
  const { projectId } = req.params;
  ensureDirs(projectId);
  const dir = pagesDir(projectId);
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json"));
  const items = files.map(f => {
    const data = readJsonSafe(path.join(dir, f));
    return { slug: data.slug, title: data.title, file: f };
  });
  res.json({ items });
}

export async function getPage(req: Request, res: Response) {
  const { projectId, slug } = req.params;
  const fp = path.join(pagesDir(projectId), `${slug}.json`);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: "Page not found" });
  const data = readJsonSafe(fp);
  res.json(data);
}

export async function upsertPage(req: Request, res: Response) {
  const { projectId, slug } = req.params;
  try {
    const parsed = PageJson.parse(req.body);
    if (parsed.slug !== slug) {
      return res.status(400).json({ error: "slug in URL and body must match" });
    }
    writeJsonPretty(path.join(pagesDir(projectId), `${slug}.json`), parsed);
    return res.json({ ok: true });
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Invalid JSON" });
  }
}

// ---------- collections (raw JSON pass-through, optional schema per collection) ----------
export async function listCollections(req: Request, res: Response) {
  const { projectId } = req.params;
  ensureDirs(projectId);
  const dir = collectionsDir(projectId);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(".json")) : [];
  res.json({ items: files });
}

export async function getCollection(req: Request, res: Response) {
  const { projectId, name } = req.params;
  const fp = path.join(collectionsDir(projectId), `${name}.json`);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: "Collection not found" });
  res.json(readJsonSafe(fp));
}

export async function upsertCollection(req: Request, res: Response) {
  const { projectId, name } = req.params;
  try {
    writeJsonPretty(path.join(collectionsDir(projectId), `${name}.json`), req.body);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "Invalid JSON" });
  }
}

// ---------- assets: presigned upload (images/videos) ----------
export async function getPresignedUpload(req: Request, res: Response) {
  const { key, contentType } = req.query as { key?: string; contentType?: string };
  if (!key) return res.status(400).json({ error: "key required (S3 object key)" });
  const command = new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType || "application/octet-stream" });
  const url = await getSignedUrl(s3, command, { expiresIn: 60 * 5 });
  res.json({ url, bucket: BUCKET, key });
}

// ---------- deploy (sync /dist + /cms to S3 and invalidate) ----------
export async function deployFromCms(req: Request, res: Response) {
  const { projectId } = req.params;
  try {
    // 1) copy cms → dist/cms to keep runtime fetch paths working
    const appDir = path.join(ROOT, projectId);
    const cmsPath = path.join(appDir, "cms");
    const distCms = path.join(appDir, "dist", "cms");
    fs.mkdirSync(distCms, { recursive: true });
    if (fs.existsSync(cmsPath)) {
      for (const ent of fs.readdirSync(cmsPath, { withFileTypes: true })) {
        const from = path.join(cmsPath, ent.name);
        const to = path.join(distCms, ent.name);
        if (ent.isDirectory()) continue;
        fs.copyFileSync(from, to);
      }
    }

    // 2) upload dist/** to s3 under <projectId>/
    const distDir = path.join(appDir, "dist");
    await uploadDirectoryToS3(distDir, BUCKET, `${projectId}/`);

    // 3) find CF distribution by S3 origin and invalidate
    const bound = await findDistributionByS3Origin(BUCKET, projectId);
    if (bound?.Id) {
      await invalidateCloudFront(bound.Id, ["/*"]);
    }

    res.json({ ok: true, bucket: BUCKET, projectPrefix: `${projectId}/` });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || "Deploy failed" });
  }
}
