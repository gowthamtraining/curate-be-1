import { Request, Response } from "express";
import { projectsService } from "../services";
import { ProjectType } from "../types/projects.types";
import AWS from "aws-sdk";
import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  GetBucketVersioningCommand,
  ListObjectVersionsCommand,
  type ObjectIdentifier,
} from "@aws-sdk/client-s3";
import {  PutObjectCommand } from "@aws-sdk/client-s3";

import { requestCancellation } from "../utils/geminiGenerator";
import { ProjectModel } from "../models/project.model";
const S3_BUCKET = process.env.S3_TEMP_BUCKET_NAME || "";
const S3_PUBLIC_PREFIX = process.env.S3_PUBLIC_PREFIX || "public"; // e.g. 'public'
const CLOUDFRONT_BASE = process.env.CLOUDFRONT_BASE || ""; // optional https://dxxx.cloudfront.net
const s3 = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
  credentials:
    process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
      ? {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
        }
      : undefined,
});
type CMSContentType = "text" | "media" | "collections";
type PageJson = {
  page: string;
  componentdata: Array<{
    contenttype: CMSContentType;
    id: string;
    value: any;
  }>;
};
function isPageJsonValid(slug: string, body: any): { ok: boolean; err?: string } {
  if (!body || typeof body !== "object") return { ok: false, err: "Body must be object" };
  if (typeof body.page !== "string") return { ok: false, err: 'Missing "page" string' };
  if (body.page !== slug) return { ok: false, err: `page must equal slug "${slug}"` };
  if (!Array.isArray(body.componentdata)) return { ok: false, err: 'Missing "componentdata" array' };
  for (const [i, row] of body.componentdata.entries()) {
    if (!row || typeof row !== "object") return { ok: false, err: `Row[${i}] not object` };
    if (!["text", "media", "collections"].includes(row.contenttype))
      return { ok: false, err: `Row[${i}] invalid contenttype` };
    if (typeof row.id !== "string" || !row.id.trim())
      return { ok: false, err: `Row[${i}] missing id` };
    if (row.contenttype === "media") {
      if (!row.value || typeof row.value !== "object")
        return { ok: false, err: `Row[${i}] media value must be object` };
      if (typeof row.value.path !== "string")
        return { ok: false, err: `Row[${i}] media.path must be string` };
      if (typeof row.value.alt !== "string")
        return { ok: false, err: `Row[${i}] media.alt must be string` };
    }
    if (row.contenttype === "collections") {
      if (typeof row.value !== "string")
        return { ok: false, err: `Row[${i}] collections.value must be string` };
    }
  }
  return { ok: true };
}
async function getProjectOr404(projectId: string, res: Response) {
  const proj = await ProjectModel.findById(projectId).lean();
  if (!proj) {
    res.status(404).json({ success: false, message: "Project not found" });
    return null;
  }
  return proj;
}

const getProjectContentData = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { projectData, userId, projectId, chatData } =
      req.body || "A portfolio website";

    const websiteContent = await projectsService.generatePlanningData(
      projectData,
      userId,
      projectId,
      chatData
    );

    if (websiteContent.success) {
      res.status(200).json(websiteContent);
    } else {
      // Check if it's a token-related error
      if (websiteContent.message.includes("Insufficient token balance")) {
        res.status(402).json({
          success: false,
          message: websiteContent.message,
        });
      } else {
        res.status(400).json({
          success: false,
          message: websiteContent.message || "Content generation failed",
        });
      }
    }
  } catch (error: any) {
    console.error("getProjectContentData error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch data",
      error: error.message || "Unknown server error",
    });
  }
};

const createProjectController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const projectData: ProjectType = req.body;
    const result = await projectsService.createProject(projectData);

    if (result.success) {
      return res.status(201).json(result);
    } else {
      return res.status(400).json(result);
    }
  } catch (error) {
    console.error("Create projetc controller error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

const updateContentController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { userId, projectId, description, chatData } = req.body;
    console.log(req.body, "req.body");
    if (!userId || !projectId || description === undefined) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: userId, projectId, or description.",
      });
    }

    const newContentResponse = await projectsService.updatePlanningData(
      userId,
      projectId,
      description,
      chatData
    );
    console.log(newContentResponse, "newContentResponse");
    return res.status(200).json(newContentResponse);
  } catch (error: any) {
    console.error("Error in updateContentController:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

const getChatHistoryController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { projectId } = req.params;

    if (!projectId) {
      res.status(400).json({
        success: false,
        message: "Missing projectId in request parameters.",
      });
      return;
    }

    const result = await projectsService.getChatHistory(projectId);

    if (result.success) {
      res.status(200).json(result);
    } else {
      res.status(404).json(result);
    }
  } catch (error: any) {
    console.error("Controller error fetching chat history:", error);
    res.status(500).json({
      success: false,
      message:
        error.message || "Internal server error while fetching chat history.",
    });
  }
};

const getProjectDataController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { projectId } = req.params;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: "Project ID is required.",
      });
    }

    const result = await projectsService.getProjectData(projectId);

    return res.status(result.success ? 200 : 404).json(result);
  } catch (error: any) {
    console.error("Controller error fetching project data:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Internal server error.",
    });
  }
};

const getAllProjectsController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "Missing userId in request parameters.",
      });
    }

    const result = await projectsService.getAllProjects(userId);

    if (result.success) {
      return res.status(200).json(result);
    } else {
      return res.status(500).json(result);
    }
  } catch (error) {
    console.error("Unexpected error in getAllProjectsController:", error);

    return res.status(500).json({
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "An unexpected error occurred while fetching projects.",
    });
  }
};

const saveEditorDataController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { projectId, editorData } = req.body;

    // Input validation
    if (!projectId || typeof projectId !== "string") {
      res.status(400).json({
        success: false,
        message: "Missing or invalid projectId.",
      });
      return;
    }

    if (
      !editorData ||
      typeof editorData !== "object" ||
      Array.isArray(editorData)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid or missing editorData.",
      });
      return;
    }

    // Call service logic
    const result = await projectsService.saveCodeEditorData(
      editorData,
      projectId
    );

    res.status(result.success ? 200 : 500).json(result);
  } catch (error: any) {
    console.error("Unexpected error in saveEditorDataController:", error);

    const message =
      error instanceof Error ? error.message : "Unexpected server error";

    res.status(500).json({
      success: false,
      message,
    });
  }
};

const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});

// CloudFront is global; region parameter is effectively ignored but we'll default to us-east-1
const cloudfrontClient = new AWS.CloudFront({
  region: process.env.AWS_REGION || "us-east-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const trimSlashes = (s: string) => s.replace(/^\/+|\/+$/g, "");

function normalizeS3Domain(domain: string): string {
  const d = domain.trim().toLowerCase();
  // normalize "bucket.s3.amazonaws.com" and "bucket.s3.<region>.amazonaws.com"
  return d.replace(/^(.+)\.s3(-website)?\./, (_m, p1) => `${p1}.s3.`);
}
async function findDistributionByS3Origin(
  bucketName: string,
  projectId: string
): Promise<AWS.CloudFront.DistributionSummary | undefined> {
  const AWS_REGION = process.env.AWS_REGION;
  const wantedDomainA = normalizeS3Domain(`${bucketName}.s3.amazonaws.com`);
  const wantedDomainB = normalizeS3Domain(
    `${bucketName}.s3.${AWS_REGION}.amazonaws.com`
  );
  const wantedPath = `/${trimSlashes(projectId)}`;

  let marker: string | undefined = undefined;
  do {
    const page: AWS.CloudFront.ListDistributionsResult = await cloudfrontClient
      .listDistributions({ Marker: marker })
      .promise();

    const items = page.DistributionList?.Items || [];
    for (const dist of items) {
      const origins = dist.Origins?.Items || [];
      for (const o of origins) {
        const originDomain = normalizeS3Domain(o.DomainName || "");
        const originPath = (o.OriginPath || "").replace(/\/+$/, "");
        const isSameBucket =
          originDomain === wantedDomainA || originDomain === wantedDomainB;
        const isSamePath = originPath === wantedPath;
        if (isSameBucket && isSamePath) return dist;
      }
    }
    marker = page.DistributionList?.NextMarker;
  } while (marker);

  return undefined;
}

async function waitForDistributionDeployed(id: string) {
  while (true) {
    const out = await cloudfrontClient.getDistribution({ Id: id }).promise();
    const status = out.Distribution?.Status; // "InProgress" or "Deployed"
    if (status === "Deployed") return;
    await sleep(8000);
  }
}

// Disable then delete CF distribution
async function deleteCloudFrontDistribution(
  distributionId: string
): Promise<void> {
  const cfg = await cloudfrontClient
    .getDistributionConfig({ Id: distributionId })
    .promise();
  if (!cfg.DistributionConfig) throw new Error("Missing DistributionConfig");

  if (cfg.DistributionConfig.Enabled) {
    await cloudfrontClient
      .updateDistribution({
        Id: distributionId,
        IfMatch: cfg.ETag!,
        DistributionConfig: { ...cfg.DistributionConfig, Enabled: false },
      })
      .promise();
    await waitForDistributionDeployed(distributionId);
  }

  const fresh = await cloudfrontClient
    .getDistributionConfig({ Id: distributionId })
    .promise();
  await cloudfrontClient
    .deleteDistribution({ Id: distributionId, IfMatch: fresh.ETag! })
    .promise();
}

export async function deleteProjectFolderFromS3(
  bucketName: string,
  projectId: string
): Promise<void> {
  const prefix = `${trimSlashes(projectId)}/`;

  // Non-versioned objects
  while (true) {
    const list = await s3Client.send(
      new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: prefix,
        MaxKeys: 1000,
      })
    );
    const toDelete: ObjectIdentifier[] =
      (list.Contents || []).map((o) => ({ Key: o.Key! })) || [];
    if (toDelete.length === 0) break;

    await s3Client.send(
      new DeleteObjectsCommand({
        Bucket: bucketName,
        Delete: { Objects: toDelete, Quiet: true },
      })
    );
    if (!list.IsTruncated) break;
  }

  // Versions + delete markers (if versioned)
  const ver = await s3Client.send(
    new GetBucketVersioningCommand({ Bucket: bucketName })
  );
  if ((ver.Status || "").toLowerCase() === "enabled") {
    let keyMarker: string | undefined;
    let verMarker: string | undefined;

    while (true) {
      const vers = await s3Client.send(
        new ListObjectVersionsCommand({
          Bucket: bucketName,
          Prefix: prefix,
          MaxKeys: 1000,
          KeyMarker: keyMarker,
          VersionIdMarker: verMarker,
        })
      );

      const objects: ObjectIdentifier[] = [
        ...(vers.Versions || []).map((v) => ({
          Key: v.Key!,
          VersionId: v.VersionId,
        })),
        ...(vers.DeleteMarkers || []).map((m) => ({
          Key: m.Key!,
          VersionId: m.VersionId,
        })),
      ];

      if (objects.length === 0) break;

      await s3Client.send(
        new DeleteObjectsCommand({
          Bucket: bucketName,
          Delete: { Objects: objects, Quiet: true },
        })
      );

      if (!vers.IsTruncated) break;
      keyMarker = vers.NextKeyMarker;
      verMarker = vers.NextVersionIdMarker;
    }
  }

  console.log(`✅ Deleted s3://${bucketName}/${prefix}`);
}

// ---------- 2) Find & delete the CloudFront for that project path ----------
export async function deleteCloudFrontForProject(
  bucketName: string,
  projectId: string
): Promise<void> {
  const dist = await findDistributionByS3Origin(bucketName, projectId);
  if (!dist) {
    console.log(
      `ℹ️ No CloudFront distribution found for s3://${bucketName}/${trimSlashes(
        projectId
      )} (OriginPath="/${trimSlashes(projectId)}"). Skipping CF delete.`
    );
    return;
  }
  await deleteCloudFrontDistribution(dist.Id!);
  console.log(
    `🧨 Deleted CloudFront distribution: ${dist.Id} (${dist.DomainName})`
  );
}

// ---------- Orchestrator (your requested order: S3 first, then CF) ----------
export async function destroyProject(
  bucketName: string,
  projectId: string
): Promise<void> {
  // 1) Delete the project folder from S3
  await deleteProjectFolderFromS3(bucketName, projectId);

  // 2) Find & delete the CloudFront bound to that OriginPath
  await deleteCloudFrontForProject(bucketName, projectId);

  console.log(
    `✅ Done: removed '${projectId}' from S3 and deleted its CloudFront distribution (if any).`
  );
}

const deleteProjectController = async (
  req: Request,
  res: Response
): Promise<any> => {
  const { id: projectId } = req.params;
  const bucketName = process.env.S3_TEMP_BUCKET_NAME || "";
  try {
    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: "Project ID is required.",
      });
    }
    destroyProject(bucketName, projectId);

    const result = await projectsService.deleteProject(projectId);

    return res.status(result.success ? 200 : 404).json(result);
  } catch (error: any) {
    console.error("Controller Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
};

const getGitBranches = async (req: Request, res: Response): Promise<any> => {
  const { projectId } = req.params;
  const { githubUsername, githubAccessToken } = req.body;
  try {
    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: "Project ID is required.",
      });
    }

    console.log("Fetching branches for project:", projectId);
    console.log("GitHub Username:", githubUsername);
    console.log("GitHub Access Token:", githubAccessToken);

    const result = await projectsService.getGitBranches(
      projectId,
      githubUsername,
      githubAccessToken
    );

    return res.status(200).json(result);
  } catch (error: any) {
    console.error("Controller Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
};

const cancelGenerationController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { projectId } = req.params;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: "Project ID is required.",
      });
    }

    console.log(
      `Cancel generation request received for project: ${projectId}`
    );

    requestCancellation(projectId);

    return res.status(200).json({
      success: true,
      message: "Generation cancellation requested",
    });
  } catch (error: any) {
    console.error("Error in cancelGenerationController:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Failed to cancel generation",
    });
  }
};


export const getCmsPages = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;
    const proj = await ProjectModel.findById(projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Project not found" });
    const pagesObj = (proj as any).cmsData?.pages || {};
    const slugs = Object.keys(pagesObj).sort((a,b)=>a.localeCompare(b));
    return res.json(slugs);
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Error" });
  }
};

export const getCmsBlob = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;
    const proj = await ProjectModel.findById(projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Project not found" });
    return res.json((proj as any).cmsData || { pages: {}, collections: {}, manifests: {} });
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Error" });
  }
};

export const getCmsPage = async (req: Request, res: Response) => {
  try {
    const { projectId, slug } = req.params;
    const proj = await ProjectModel.findById(projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Project not found" });
    const page = (proj as any).cmsData?.pages?.[slug];
    if (!page) return res.status(404).json({ success: false, message: "Page not found" });
    return res.json(page);
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Error" });
  }
};


export const saveCmsPage = async (req: Request, res: Response) => {
  try {
    const { projectId, slug } = req.params;
    const body = req.body;

    const proj = await ProjectModel.findById(projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Project not found" });

    if (!proj.cmsData) proj.set("cmsData", { pages: {}, collections: {}, manifests: {} });
    if (!proj.cmsData.pages) proj.set("cmsData.pages", {});

    proj.set(`cmsData.pages.${slug}`, body);
    proj.markModified(`cmsData.pages.${slug}`);
    proj.markModified("cmsData");

    await proj.save();
    return res.json({ success: true, page: body });
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Error" });
  }
};

/* ---------- NEW: Collections ---------- */

export const getCmsCollections = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;
    const proj = await ProjectModel.findById(projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Project not found" });
    const collections = (proj as any).cmsData?.collections || {};
    return res.json(Object.keys(collections).sort((a,b)=>a.localeCompare(b)));
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Error" });
  }
};

export const getCmsCollection = async (req: Request, res: Response) => {
  try {
    const { projectId, name } = req.params;
    const proj = await ProjectModel.findById(projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Project not found" });
    const coll = (proj as any).cmsData?.collections?.[name];
    if (!coll) return res.json([]); // empty list instead of 404
    return res.json(Array.isArray(coll) ? coll : []);
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Error" });
  }
};

export const saveCmsCollection = async (req: Request, res: Response) => {
  try {
    const { projectId, name } = req.params;
    const items = req.body; // expect an array

    if (!Array.isArray(items)) {
      return res.status(400).json({ success: false, message: "Collection body must be an array" });
    }

    const proj = await ProjectModel.findById(projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Project not found" });

    if (!proj.cmsData) proj.set("cmsData", { pages: {}, collections: {}, manifests: {} });
    if (!proj.cmsData.collections) proj.set("cmsData.collections", {});

    proj.set(`cmsData.collections.${name}`, items);
    proj.markModified(`cmsData.collections.${name}`);
    proj.markModified("cmsData");

    await proj.save();
    return res.json({ success: true, name, items });
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Error" });
  }
};

export const uploadCmsAsset = async (req: Request, res: Response) => {
  try {
    if (!S3_BUCKET) {
      return res.status(500).json({ success: false, message: "S3 bucket not configured" });
    }
    const { projectId } = req.params;
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) return res.status(400).json({ success: false, message: "No file" });

    const safeName = (file.originalname || "asset.bin").replace(/[^\w.\-]+/g, "_");
    const ts = Date.now();
    const filename = `${ts}_${safeName}`;

    // site serves at https://<cf>/<projectId>/*
    const sitePath = `/images/generated/${filename}`;
    const key = `${projectId.replace(/^\/+|\/+$/g, "")}${sitePath}`.replace(/^\/+/, "");

    await s3.send(
      new PutObjectCommand({
        Bucket: S3_BUCKET,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype || undefined,
        ACL: "public-read",
      })
    );

    const absoluteUrl = CLOUDFRONT_BASE
      ? `${CLOUDFRONT_BASE.replace(/\/$/, "")}/${projectId.replace(/^\/+|\/+$/g, "")}${sitePath}`
      : undefined;

    return res.json({ success: true, path: sitePath, url: absoluteUrl });
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e?.message || "Upload error" });
  }
};

import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import mime from "mime-types";
import { Chat } from "../models/Chat";
import { invalidateCloudFrontCache } from "../utils/geminiGenerator";

/* ------------------------------- tiny utils ------------------------------- */

const emptyDir = (dir: string) => {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir)) {
    const p = path.join(dir, e);
    fs.rmSync(p, { recursive: true, force: true });
  }
};

const ensureDir = (p: string) => fs.mkdirSync(p, { recursive: true });

/** parse <boltAction filePath="...">…</boltAction> and <file path="...">…</file> */
function parseFilesFromBoltArtifact(text: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!text) return map;

  const reBolt =
    /<boltAction\s+type="file"[^>]*\bfilePath="([^"]+)"[^>]*>([\s\S]*?)<\/boltAction>/gi;
  const reFile = /<file\b[^>]*\bpath="([^"]+)"[^>]*>([\s\S]*?)<\/file>/gi;

  let m: RegExpExecArray | null;
  while ((m = reBolt.exec(text)) !== null) {
    const rel = m[1].replace(/^\.?\/*/, "");
    map.set(rel, m[2]);
  }
  while ((m = reFile.exec(text)) !== null) {
    const rel = m[1].replace(/^\.?\/*/, "");
    if (!map.has(rel)) map.set(rel, m[2]);
  }
  return map;
}

function rehydrateFromArtifact(targetRoot: string, artifact: string) {
  const files = parseFilesFromBoltArtifact(artifact);
  for (const [rel, body] of files) {
    const abs = path.join(targetRoot, rel);
    ensureDir(path.dirname(abs));
    fs.writeFileSync(abs, body, "utf8");
  }
}

function promoteReactStarter(root: string) {
  const from = path.join(root, "react-starter");
  if (!fs.existsSync(from)) return;
  for (const entry of fs.readdirSync(from)) {
    const src = path.join(from, entry);
    const dest = path.join(root, entry);
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(src, dest);
  }
  fs.rmSync(from, { recursive: true, force: true });
}

function findAppDir(root: string) {
  const pkgAtRoot = path.join(root, "package.json");
  if (fs.existsSync(pkgAtRoot)) return root;

  const entries = fs.readdirSync(root, { withFileTypes: true });
  const candidates: Array<{ dir: string; hasBuild: boolean }> = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const d = path.join(root, e.name);
    const pkg = path.join(d, "package.json");
    if (fs.existsSync(pkg)) {
      try {
        const json = JSON.parse(fs.readFileSync(pkg, "utf8"));
        candidates.push({ dir: d, hasBuild: !!json?.scripts?.build });
      } catch {
        candidates.push({ dir: d, hasBuild: false });
      }
    }
  }
  const pref = candidates.find((c) => c.hasBuild) || candidates[0];
  return pref ? pref.dir : root;
}

function patchPackageJson(appDir: string) {
  const pkgPath = path.join(appDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    fs.writeFileSync(
      pkgPath,
      JSON.stringify(
        {
          name: "react-starter",
          private: true,
          version: "0.0.1",
          type: "module",
          scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
          dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
          devDependencies: { vite: "5.4.11", "@vitejs/plugin-react": "4.3.4" },
        },
        null,
        2
      ),
      "utf8"
    );
  }
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  pkg.type = "module";
  pkg.scripts = pkg.scripts || {};
  if (!pkg.scripts.build) pkg.scripts.build = "vite build";
  pkg.devDependencies = pkg.devDependencies || {};
  pkg.devDependencies.vite = pkg.devDependencies.vite || "5.4.11";
  pkg.devDependencies["@vitejs/plugin-react"] =
    pkg.devDependencies["@vitejs/plugin-react"] || "4.3.4";
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), "utf8");
}

/* --------------------------- CMS injection helpers --------------------------- */
type CmsData = {
  pages?: Record<string, any>;
  collections?: Record<string, any>;
  manifests?: Record<string, any>;
};

const safeJson = (obj: any) => JSON.stringify(obj ?? {}, null, 2);

function writeFilePretty(filePath: string, data: any) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, safeJson(data), "utf8");
}

function purgeDirIfExists(dirPath: string) {
  if (!fs.existsSync(dirPath)) return;
  fs.rmSync(dirPath, { recursive: true, force: true });
}

/**
 * Write CMS into a baseDir/cms tree:
 *   <baseDir>/cms/cms.json
 *   <baseDir>/cms/pages/<slug>.json
 *   <baseDir>/cms/collections/<name>.json
 *   <baseDir>/cms/manifests/<name>.json
 */
function writeCmsTree(baseDir: string, cms: CmsData) {
  const cmsRoot = path.join(baseDir, "cms");
  const pagesDir = path.join(cmsRoot, "pages");
  const collectionsDir = path.join(cmsRoot, "collections");
  const manifestsDir = path.join(cmsRoot, "manifests");

  purgeDirIfExists(cmsRoot);
  fs.mkdirSync(cmsRoot, { recursive: true });

  writeFilePretty(path.join(cmsRoot, "cms.json"), cms);

  const pages = cms.pages || {};
  fs.mkdirSync(pagesDir, { recursive: true });
  for (const [slug, data] of Object.entries(pages)) {
    writeFilePretty(path.join(pagesDir, `${slug}.json`), data);
  }

  const collections = cms.collections || {};
  fs.mkdirSync(collectionsDir, { recursive: true });
  for (const [name, data] of Object.entries(collections)) {
    writeFilePretty(path.join(collectionsDir, `${name}.json`), data);
  }

  const manifests = cms.manifests || {};
  fs.mkdirSync(manifestsDir, { recursive: true });
  for (const [name, data] of Object.entries(manifests)) {
    writeFilePretty(path.join(manifestsDir, `${name}.json`), data);
  }
}

/**
 * Write CMS to all likely locations:
 *   1) public (for runtime fetch /cms/…)
 *   2) src (for compile-time imports)
 *   3) (optionally) dist after build
 */
function writeCmsEverywhere(appDir: string, cms: CmsData, distDir?: string) {
  // 1) public
  const publicDir = path.join(appDir, "public");
  fs.mkdirSync(publicDir, { recursive: true });
  writeCmsTree(publicDir, cms);

  // 2) src (only if project has a src dir or you rely on imports)
  const srcDir = path.join(appDir, "src");
  if (fs.existsSync(srcDir)) {
    const srcCmsRoot = path.join(srcDir, "cms");
    purgeDirIfExists(srcCmsRoot);
    fs.mkdirSync(srcCmsRoot, { recursive: true });

    // mirror the same structure inside src/cms
    writeFilePretty(path.join(srcCmsRoot, "cms.json"), cms);

    const pages = cms.pages || {};
    const pagesDir = path.join(srcCmsRoot, "pages");
    fs.mkdirSync(pagesDir, { recursive: true });
    for (const [slug, data] of Object.entries(pages)) {
      writeFilePretty(path.join(pagesDir, `${slug}.json`), data);
    }

    const collections = cms.collections || {};
    const collectionsDir = path.join(srcCmsRoot, "collections");
    fs.mkdirSync(collectionsDir, { recursive: true });
    for (const [name, data] of Object.entries(collections)) {
      writeFilePretty(path.join(collectionsDir, `${name}.json`), data);
    }

    const manifests = cms.manifests || {};
    const manifestsDir = path.join(srcCmsRoot, "manifests");
    fs.mkdirSync(manifestsDir, { recursive: true });
    for (const [name, data] of Object.entries(manifests)) {
      writeFilePretty(path.join(manifestsDir, `${name}.json`), data);
    }
  }

  // 3) dist (if provided, copy runtime tree so the site definitely serves new JSON)
  if (distDir && fs.existsSync(distDir)) {
    writeCmsTree(distDir, cms);
  }
}
function normalizeHost(u?: string) {
  return (u || "").replace(/^https?:\/\//, "").replace(/\/.*/, "");
}

async function resolveDistributionIdByDomain(
  cf: AWS.CloudFront,
  domainName: string
): Promise<string> {
  let Marker: string | undefined;
  do {
    const out = await cf.listDistributions({ Marker }).promise();
    const items = out.DistributionList?.Items || [];
    const hit = items.find((d) => d.DomainName === domainName);
    if (hit?.Id) return hit.Id;
    Marker = out.DistributionList?.NextMarker;
  } while (Marker);
  throw new Error(`No distribution found for host: ${domainName}`);
}
function walkFiles(dir: string): string[] {
  const out: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

/** Choose cache headers based on filename */
function cacheHeadersFor(key: string): { CacheControl?: string } {
  const lower = key.toLowerCase();

  // HTML should never be cached
  if (lower.endsWith(".html")) {
    return { CacheControl: "no-cache, no-store, must-revalidate" };
  }

  // simple heuristic: treat files that include a hash as immutable
  // e.g. app.3f2c9a1.js, styles-8a7bcf1.css, image.12ab34cd.png
  const hasHash = /[\.\-_][0-9a-f]{7,}\./.test(lower);
  if (hasHash) {
    return { CacheControl: "public, max-age=31536000, immutable" };
  }

  // fallback: short cache
  return { CacheControl: "public, max-age=300" };
}

async function deleteS3Prefix(s3: AWS.S3, bucket: string, prefix: string) {
  let ContinuationToken: string | undefined = undefined;

  do {
    const listed = await s3
      .listObjectsV2({ Bucket: bucket, Prefix: prefix, ContinuationToken })
      .promise();

    if (listed.Contents && listed.Contents.length > 0) {
      const toDelete = listed.Contents.map((o) => ({ Key: o.Key! }));
      // Delete in batches of 1000
      for (let i = 0; i < toDelete.length; i += 1000) {
        const chunk = toDelete.slice(i, i + 1000);
        await s3
          .deleteObjects({ Bucket: bucket, Delete: { Objects: chunk } })
          .promise();
      }
    }

    ContinuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (ContinuationToken);
}

/** Upload entire local folder to s3://bucket/prefix (after clean) */
export async function syncDirectoryToS3(
  distDir: string,
  bucket: string,
  prefix: string,
  s3: AWS.S3
) {
  // 1) Remove existing content under the prefix (fresh deploy)
  await deleteS3Prefix(s3, bucket, prefix);

  // 2) Upload everything from dist
  const files = walkFiles(distDir);
  for (const abs of files) {
    const rel = path.relative(distDir, abs).replace(/\\/g, "/");
    const key = `${prefix}${rel}`.replace(/\/+/g, "/");

    const Body = fs.readFileSync(abs);
    const ContentType = (mime.lookup(rel) || "application/octet-stream").toString();
    const { CacheControl } = cacheHeadersFor(rel);

    await s3
      .upload({ Bucket: bucket, Key: key, Body, ContentType, CacheControl })
      .promise();
    // Optional: console.log(`Uploaded ${key}`);
  }
}


/* ---------------------------- MAIN CONTROLLER ---------------------------- */

export const deployProjectController = async (req: Request, res: Response) => {
  const { projectId } = req.params;

  try {
    const project = await ProjectModel.findById(projectId);
    if (!project)
      return res
        .status(404)
        .json({ success: false, message: "Project not found" });

    // 1) Latest generated artifact from Chat (source files)
    const chat = await Chat.findOne({ projectId });
    const lastMsg =
      Array.isArray(chat?.messages) && chat.messages.length
        ? chat.messages[chat.messages.length - 1]
        : null;
    const artifact: string = lastMsg?.projectContent || "";
    if (!artifact.trim()) {
      return res.status(400).json({
        success: false,
        message: "No previous generated artifact to deploy.",
      });
    }

    // 2) Rehydrate to disk
    const OUTPUT_ROOT = path.join(process.cwd(), "generated");
    const workDir = path.join(OUTPUT_ROOT, projectId);
    ensureDir(workDir);
    emptyDir(workDir);
    rehydrateFromArtifact(workDir, artifact);
    promoteReactStarter(workDir);

    // 3) Find app dir & patch package.json
    const appDir = findAppDir(workDir);
    for (const f of [
      "node_modules",
      "package-lock.json",
      "yarn.lock",
      "pnpm-lock.yaml",
    ]) {
      const p = path.join(appDir, f);
      if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
    }
    patchPackageJson(appDir);

    // 3.5) 🔁 Inject the current CMS data (overwrite whatever was in the artifact)
    const cmsData: CmsData = (project as any).cmsData || {
      pages: {},
      collections: {},
      manifests: {},
    };
    console.log(cmsData,"cmsDatacmsData")
    writeCmsEverywhere(appDir, cmsData); 

    // 4) Install & build
    execSync("npm i --no-audit --no-fund", {
      cwd: appDir,
      stdio: "inherit",
    });
    execSync("npm run build", { cwd: appDir, stdio: "inherit" });

    const distDir = path.join(appDir, "dist");
  if (!fs.existsSync(distDir)) {
    const listing = fs.readdirSync(appDir).join(", ");
    throw new Error(
      `dist directory not found at ${distDir}. Contents of appDir: ${listing}`
    );
  }

    // 5) S3 upload (update only; do NOT create/change CloudFront)
    const awsCfg = {
      region: process.env.AWS_REGION || "",
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
      bucket:
        process.env.S3_TEMP_BUCKET_NAME ||
        "",
    };
    if (!awsCfg.bucket)
      throw new Error(
        "S3 bucket missing. Set S3_BUCKET_NAME or S3_TEMP_BUCKET_NAME."
      );

    const s3 = new AWS.S3({
    region: awsCfg.region,
    credentials: {
      accessKeyId: awsCfg.accessKeyId,
      secretAccessKey: awsCfg.secretAccessKey,
    },
  });
    await syncDirectoryToS3(distDir, awsCfg.bucket, `${projectId}/`, s3);
    console.log(`[deploy] S3 sync complete: s3://${awsCfg.bucket}/${projectId}/`);

    // 6) CloudFront: invalidate existing distribution only
    const cf = new AWS.CloudFront({
      region: awsCfg.region,
      credentials: {
        accessKeyId: awsCfg.accessKeyId,
        secretAccessKey: awsCfg.secretAccessKey,
      },
    });

    let cloudfrontUrl = project.cloudfrontUrl || ""; // e.g., https://xxxx.cloudfront.net
    let distId: string | undefined =
      (project as any).cloudfrontDistId || undefined;

    if (!distId) {
      const domain = normalizeHost(cloudfrontUrl);
      if (!domain)
        throw new Error(
          "CloudFront URL missing on project; cannot invalidate cache."
        );
      distId = await resolveDistributionIdByDomain(cf, domain);
      console.log(`[deploy] Resolved CF distribution id: ${distId} for ${domain}`);
      await ProjectModel.findByIdAndUpdate(projectId, {
        cloudfrontDistId: distId,
      });
    }

    try {
      await invalidateCloudFrontCache(distId as string);
      console.log(`[deploy] CloudFront invalidated: ${distId}`);
    } catch (e) {
      console.warn("CloudFront invalidation warning:", e);
    }

    // 7) Persist & respond
    const s3Url = `http://${awsCfg.bucket}.s3-website.${awsCfg.region}.amazonaws.com/${projectId}/`;
    await ProjectModel.findByIdAndUpdate(projectId, {
      s3Url,
      cloudfrontUrl, // unchanged
      updatedAt: new Date(),
    });

    return res.json({
      success: true,
      message:
        "Deployment completed (CMS injected, S3 updated, CloudFront invalidated)",
      s3Url,
      cloudfrontUrl,
      cloudfrontDistId: distId,
    });
  } catch (e: any) {
    console.error("deployProjectController error:", e);
    return res
      .status(500)
      .json({ success: false, message: e?.message || "Deploy error" });
  }
};


export default {
  getProjectContentData,
  createProjectController,
  updateContentController,
  getChatHistoryController,
  getProjectDataController,
  getAllProjectsController,
  saveEditorDataController,
  deleteProjectController,
  getGitBranches,
  cancelGenerationController,
  deployProjectController,
  uploadCmsAsset,
  saveCmsPage,
  getCmsPage,
  getCmsBlob,
  getCmsPages,
  saveCmsCollection,
  getCmsCollection,
  getCmsCollections
};
