export type FileOp = { file: string; status: "created" | "updated" };
type CFCreateResult = { id: string; domain: string };
type CMSContentType = "text" | "media" | "collections";
type PageJson = {
  page: string;
  componentdata: Array<{
    contenttype: CMSContentType;
    id: string;
    value: any; // string | {text:string, rich?:boolean} | {path:string, alt:string}
  }>;
};

export interface GenerateWebsiteOptions {
  userTask: string;
  projectId: string;
  projectData: any;        // use same ID as your /generator/<projectId> folder
  bucketName?: string;
  totalTimeoutMs?: () => number;
  isUpdateCall?: boolean;       // NEW (still supported)
  prevProjectContent?: string;  // NEW: full previous <boltArtifact> blob (last message only)
}
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import dotenv from "dotenv";
dotenv.config();
import path from "node:path"
import fs from "fs";
import { execSync, spawn } from "child_process";
import AWS from "aws-sdk";
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketPolicyCommand,
  PutBucketLifecycleConfigurationCommand,
  PutBucketWebsiteCommand,
  BucketLifecycleConfiguration,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import mime from "mime-types";

import { applyBolt } from "./boltRunner.ts";
import { designFeatures, designFonts, paletteRoles } from "./design-scheme.ts";
import { saveChatMessage } from "./chatUtils";
import { pushProjectToGithub } from "../controllers/deployment.controller.ts";
import { ProjectModel } from "../models/project.model";
import { GoogleGenAI } from "@google/genai";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}
interface Message {
  role: "user" | "assistant";
  content: string;
}

const GEMINI_API_KEY: any = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY in env");
  process.exit(1);
}

const API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = "gemini-live-2.5-flash-preview"; // use "gemini-2.0-flash-live" to force WebSocket

//#region s3 and cloudfront

/* ---------- S3 ---------- */
const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});
const cloudfrontClient = new AWS.CloudFront({
  region: process.env.AWS_REGION || "us-east-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});
// --- Helper Functions ---

const uploadDirectoryToS3 = async (
  localPath: string,
  bucketName: string,
  s3Prefix: string
): Promise<void> => {
  console.log(
    `Uploading directory ${localPath} to S3 bucket ${bucketName} with prefix ${s3Prefix}`
  );
  const items = fs.readdirSync(localPath);
  for (const item of items) {
    const fullPath = path.join(localPath, item);
    const key = path.join(s3Prefix, item).replace(/\\/g, "/");
    if (fs.statSync(fullPath).isDirectory()) {
      await uploadDirectoryToS3(fullPath, bucketName, `${key}/`);
    } else {
      const fileContent = fs.readFileSync(fullPath);
      const isJson = /\.json$/i.test(item);
      const contentType = (mime.lookup(item)) || "application/octet-stream";
      const cacheControl = isJson
        ? "public, max-age=60, must-revalidate"
        : "public, max-age=2592000, must-revalidate";
      await new Upload({
        client: s3Client,
        params: {
          Bucket: bucketName,
          Key: key,
          Body: fileContent,
          ContentType: contentType,
          CacheControl: cacheControl,
        },
      }).done();
      console.log(`✅ Uploaded to S3: ${key} (Content-Type: ${contentType})`);
    }
  }
};

const updateS3BucketPolicy = async (bucketName: string): Promise<void> => {
  const bucketPolicy = {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "PublicReadGetObject",
        Effect: "Allow",
        Principal: "*",
        Action: "s3:GetObject",
        Resource: `arn:aws:s3:::${bucketName}/*`,
      },
    ],
  };
  try {
    console.log(
      `Updating S3 bucket policy for ${bucketName} to allow public read access...`
    );
    await s3Client.send(
      new PutBucketPolicyCommand({
        Bucket: bucketName,
        Policy: JSON.stringify(bucketPolicy),
      })
    );
    console.log(`S3 bucket policy for ${bucketName} updated successfully.`);
  } catch (error) {
    console.error(`Error updating S3 bucket policy for ${bucketName}:`, error);
    throw new Error(
      `Failed to update S3 bucket policy: ${(error as Error).message}`
    );
  }
};

const setS3WebsiteConfiguration = async (bucketName: string): Promise<void> => {
  const websiteConfiguration = {
    Bucket: bucketName,
    WebsiteConfiguration: {
      IndexDocument: {
        Suffix: "index.html",
      },
      ErrorDocument: {
        Key: "index.html",
      },
    },
  };

  try {
    console.log(`Setting S3 website configuration for ${bucketName}...`);
    await s3Client.send(new PutBucketWebsiteCommand(websiteConfiguration));
    console.log(`S3 website configuration for ${bucketName} set successfully.`);
  } catch (error) {
    console.error(
      `Error setting S3 website configuration for ${bucketName}:`,
      error
    );
    throw new Error(
      `Failed to set S3 website configuration: ${(error as Error).message}`
    );
  }
};


const setS3LifecyclePolicy = async (bucketName: string): Promise<void> => {
  const lifecycleConfiguration = {
    Rules: [
      {
        ID: "ExpireObjectsAfter30Days",
        Filter: { Prefix: "" },
        Status: "Enabled",
        Expiration: {
          Days: 30,
        },
      },
    ],
  };
  try {
    console.log(
      `Setting S3 lifecycle policy for ${bucketName} (30-day expiration)...`
    );
    await s3Client.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: bucketName,
        LifecycleConfiguration:
          lifecycleConfiguration as BucketLifecycleConfiguration,
      })
    );
    console.log(
      `S3 lifecycle policy for ${bucketName} set to expire objects after 30 days.`
    );
  } catch (error) {
    console.warn(
      `Warning: Could not set S3 lifecycle rule for ${bucketName}. Manual cleanup might be required: ${(error as Error).message
      }`
    );
  }
};


function normalizeS3Domain(domain: string): string {
  const d = domain.trim().toLowerCase();
  return d.replace(/^(.+)\.s3(-website)?\./, (_m, p1) => `${p1}.s3.`);
}

async function findDistributionByS3Origin(
  bucketName: string,
  projectId: string
): Promise<AWS.CloudFront.DistributionSummary | undefined> {
  const wantedDomainA = normalizeS3Domain(`${bucketName}.s3.amazonaws.com`);
  const wantedDomainB = normalizeS3Domain(
    `${bucketName}.s3.${process.env.AWS_REGION || ""}.amazonaws.com`
  );
  const wantedPath = `/${projectId}`.replace(/\/+$/, ""); // strip trailing slash

  let marker = undefined;
  do {
    // FIX: Add proper type annotation for page
    const page =
      await cloudfrontClient.listDistributions({ Marker: marker }).promise();
    const items = page.DistributionList?.Items || [];

    for (const dist of items) {
      const origins = dist.Origins?.Items || [];
      for (const o of origins) {
        const originDomain = normalizeS3Domain(o.DomainName || "");
        const originPath = (o.OriginPath || "").replace(/\/+$/, "");
        const isSameBucket =
          originDomain === wantedDomainA ||
          (!!process.env.AWS_REGION && originDomain === wantedDomainB);
        const isSamePath = originPath === wantedPath;

        if (isSameBucket && isSamePath) {
          return dist;
        }
      }
    }
    marker = page.DistributionList?.NextMarker;
  } while (marker);

  return undefined;
}


async function invalidateCloudFront(distributionId: string, paths: string[] = ["/*"]) {
  if (!distributionId) return null;

  const cf = new CloudFrontClient({ region: process.env.AWS_REGION });
  const callerRef = `${distributionId}-${Date.now()}`; // idempotent-ish

  const res = await cf.send(
    new CreateInvalidationCommand({
      DistributionId: distributionId,
      InvalidationBatch: {
        CallerReference: callerRef,
        Paths: { Quantity: paths.length, Items: paths },
      },
    })
  );

  return res?.Invalidation?.Id || null;
}

// --- UPDATED: createCloudFrontDistribution that reuses existing bound CF if present
const createCloudFrontDistribution = async (
  bucketName: string,
  projectId: string,
  oaiId: string
): Promise<CFCreateResult> => {
  const callerReference = `${projectId}-${Date.now()}`;
  const originId = `${bucketName}-origin`;

  const desiredDistributionConfig = {
    CallerReference: callerReference,
    Aliases: { Quantity: 0, Items: [] as string[] },
    DefaultRootObject: "index.html",
    Comment: `${projectId} (Created by Curate 2.0 | staging)`,
    Enabled: true,
    Origins: {
      Quantity: 1,
      Items: [
        {
          Id: originId,
          DomainName: `${bucketName}.s3.amazonaws.com`,
          OriginPath: `/${projectId}`,
          S3OriginConfig: { OriginAccessIdentity: "" },
          OriginAccessControlId: oaiId,
          CustomHeaders: { Quantity: 0, Items: [] as any[] },
        },
      ],
    },
    DefaultCacheBehavior: {
      TargetOriginId: originId,
      ViewerProtocolPolicy: "redirect-to-https",
      MinTTL: 0,
      AllowedMethods: {
        Quantity: 2,
        Items: ["GET", "HEAD"],
        CachedMethods: { Quantity: 2, Items: ["GET", "HEAD"] },
      },
      ForwardedValues: {
        QueryString: false,
        Cookies: { Forward: "none" },
        Headers: { Quantity: 0, Items: [] as string[] },
        QueryStringCacheKeys: { Quantity: 0, Items: [] as string[] },
      },
      TrustedSigners: { Enabled: false, Quantity: 0 },
      SmoothStreaming: false,
      DefaultTTL: 86400,
      MaxTTL: 31536000,
      Compress: true,
      FieldLevelEncryptionId: "",
      LambdaFunctionAssociations: { Quantity: 0, Items: [] as any[] },
    },
    PriceClass: "PriceClass_100",
    CustomErrorResponses: {
      Quantity: 2,
      Items: [
        { ErrorCode: 403, ResponsePagePath: "/index.html", ResponseCode: "200", ErrorCachingMinTTL: 0 },
        { ErrorCode: 404, ResponsePagePath: "/index.html", ResponseCode: "200", ErrorCachingMinTTL: 0 },
      ],
    },
    ViewerCertificate: { CloudFrontDefaultCertificate: true },
  };

  try {
    console.log("Attempting to create/update CloudFront distribution...");

    // 1) Reuse distribution already bound to this S3 origin (OriginPath)
    const boundDist = await findDistributionByS3Origin(bucketName, projectId);
    if (boundDist) {
      const id = boundDist.Id || "";
      const domain = boundDist.DomainName || "";
      console.log(`Reusing existing distribution: ${id} (${domain})`);
      return { id, domain };
    }

    // 2) Otherwise: try update based on comment match; else create
    const listDistResponse = await cloudfrontClient.listDistributions().promise();
    const existingDistribution =
      listDistResponse.DistributionList?.Items?.find((dist) =>
        // NOTE: your desiredDistributionConfig uses "staging" above; this search is for "dev".
        // Keep as-is if intentional, or change to "staging" to match.
        dist.Comment?.includes(`${projectId} (Created by Curate 2.0 | dev)`)
      );

    if (existingDistribution) {
      console.log(`Found existing distribution ${existingDistribution.Id}. Attempting to update.`);
      const getDistConfigResponse = await cloudfrontClient
        .getDistributionConfig({ Id: existingDistribution.Id! })
        .promise();

      const currentConfigForUpdate = {
        ...getDistConfigResponse.DistributionConfig,
        ...desiredDistributionConfig,
      };

      const updateResponse = await cloudfrontClient
        .updateDistribution({
          DistributionConfig: currentConfigForUpdate,
          Id: existingDistribution.Id!,
          IfMatch: getDistConfigResponse.ETag!,
        })
        .promise();

      const id = updateResponse.Distribution?.Id || existingDistribution.Id || "";
      const domain =
        updateResponse.Distribution?.DomainName ||
        existingDistribution.DomainName ||
        "";
      console.log(`Updated CloudFront distribution: ${domain}`);
      return { id, domain };
    }

    const createResponse = await cloudfrontClient
      .createDistribution({ DistributionConfig: desiredDistributionConfig })
      .promise();

    const id = createResponse.Distribution?.Id || "";
    const domain = createResponse.Distribution?.DomainName || "";
    if (!domain) {
      throw new Error("CloudFront distribution creation failed: No DomainName returned.");
    }
    console.log(`Created CloudFront distribution: ${domain}`);
    return { id, domain };
  } catch (error) {
    console.error("Error creating/updating CloudFront distribution:", error);
    throw new Error(
      `Failed to create/update CloudFront distribution: ${(error as Error).message}`
    );
  }
};

// Reusable OAC creator (one per bucket, not per project)
const getOrCreateGlobalOAC = async (): Promise<{ id: string }> => {
  try {
    // Cache OAC ID to avoid listing every time
    if ((global as any)._cachedOACId) {
      return { id: (global as any)._cachedOACId };
    }

    // 1. Check if a global OAC already exists
    const listOACResponse = await cloudfrontClient
      .listOriginAccessControls({})
      .promise();

    const existingOAC = listOACResponse.OriginAccessControlList?.Items?.find(
      (oac) =>
        oac.Name === "curate-global-s3-oac" ||
        oac.Name === "68c9048621dacfce1c57643c-oai"
    );

    if (existingOAC) {
      console.log(`Found existing OAC: ${existingOAC.Id}`);
      (global as any)._cachedOACId = existingOAC.Id!;
      return { id: existingOAC.Id! };
    }

    // 2. Create a new global OAC if not found
    console.log(`Creating new global CloudFront OAC`);
    const createOACResponse = await cloudfrontClient
      .createOriginAccessControl({
        OriginAccessControlConfig: {
          Name: "curate-global-s3-oac",
          Description: "Shared OAC for all projects in the bucket",
          SigningProtocol: "sigv4",
          SigningBehavior: "always",
          OriginAccessControlOriginType: "s3",
        },
      })
      .promise();

    const oacId = createOACResponse.OriginAccessControl?.Id;
    if (!oacId) {
      throw new Error("Failed to create OAC: Missing ID in response.");
    }

    console.log(`Created global OAC with ID: ${oacId}`);
    (global as any)._cachedOACId = oacId;
    return { id: oacId };
  } catch (error) {
    console.error("Error creating/getting CloudFront OAC:", error);
    throw new Error(
      `Failed to manage CloudFront OAC: ${(error as Error).message}`
    );
  }
};

function looksLikeDistributionId(input: string): boolean {
  return /^E[A-Z0-9]{13,}$/.test(input);
}


function hostnameFrom(input: string): string {
  try { return new URL(input).hostname; } catch { return input.trim(); }
}

async function resolveDistributionId(input: string): Promise<string> {
  if (looksLikeDistributionId(input)) return input;

  const host = hostnameFrom(input).toLowerCase();

  // Paginate through distributions
  let marker = undefined;
  do {
    // FIX: Add proper type annotation for page
    const page =
      await cloudfrontClient.listDistributions({ Marker: marker }).promise();

    const items = page.DistributionList?.Items || [];
    for (const d of items) {
      const domain = d.DomainName?.toLowerCase();
      // FIX: Add proper type annotation for the callback parameter
      const aliases =
        d.Aliases?.Items?.map((a) => a.toLowerCase()) || [];

      if (domain === host || aliases.includes(host)) {
        return d.Id;
      }
    }
    marker = page.DistributionList?.NextMarker;
  } while (marker);

  throw new Error(`No distribution found for host: ${host}`);
}

const invalidateCloudFrontCache = async (identifierOrUrl: string): Promise<void> => {
  try {
    const distributionId = await resolveDistributionId(identifierOrUrl);

    console.log(
      `Initiating CloudFront cache invalidation for distribution ${distributionId}...`
    );
    const invalidationResponse = await cloudfrontClient
      .createInvalidation({
        DistributionId: distributionId,
        InvalidationBatch: {
          Paths: {
            Quantity: 1,
            Items: ["/*"],
          },
          CallerReference: `invalidation-${Date.now()}`,
        },
      })
      .promise();
    console.log(
      `CloudFront cache invalidation initiated successfully. Invalidation ID: ${invalidationResponse.Invalidation?.Id}`
    );
    console.log(
      `Please note that it may take a few minutes for changes to propagate across all edge locations.`
    );
  } catch (error) {
    console.error(`Error initiating CloudFront cache invalidation:`, error);
    throw new Error(
      `Failed to initiate cache invalidation: ${(error as Error).message}`
    );
  }
};
async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 20000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Try HEAD first (fast), then GET with cache-bust to avoid stale errors/CDN warmup issues.
 * Returns true only if the response is ok (2xx).
 */
export async function isCloudFrontDeployed(
  projectId: string,
  url: string,
  timeoutMs = 20000
): Promise<boolean> {
  try {
    const head = await fetchWithTimeout(
      url,
      { method: "HEAD", cache: "no-store", redirect: "follow" },
      timeoutMs
    );
    if (head.ok) {
      console.log(`CloudFront HEAD ok: ${url} → ${head.status}`);
      return true;
    }
  } catch (e) {
    // swallow; we'll try GET next
    console.warn("CloudFront HEAD failed:", (e as Error)?.message ?? e);
  }

  try {
    const cacheBust = url.includes("?")
      ? `${url}&t=${Date.now()}`
      : `${url}?t=${Date.now()}`;
    const get = await fetchWithTimeout(
      cacheBust,
      {
        method: "GET",
        cache: "no-store",
        redirect: "follow",
        headers: { Accept: "text/html" },
      },
      timeoutMs
    );
    console.log(
      `projectId: ${projectId} | CloudFront GET: ${url} → ${get.status}`
    );
    return get.ok;
  } catch (e) {
    // Common cases: ENOTFOUND (DNS not ready), AbortError (timeout)
    console.warn("CloudFront GET failed:", (e as Error)?.message ?? e);
    return false;
  }
}

/**
 * Poll until CloudFront is live or the overall deadline is hit.
 * Options:
 *  - totalTimeoutMs: overall time budget
 *  - intervalMs: wait between polls
 *  - perCheckTimeoutMs: timeout for each HEAD/GET probe
 */
export async function waitForCloudFront(
  projectId: string,
  url: string,
  opts: { totalTimeoutMs?: number; intervalMs?: number; perCheckTimeoutMs?: number } = {}
): Promise<boolean> {
  const totalTimeoutMs = opts.totalTimeoutMs ?? 120_000; // 2 min default
  const intervalMs = opts.intervalMs ?? 5_000; // poll every 5s
  const perCheckTimeoutMs = opts.perCheckTimeoutMs ?? 4_000;

  const deadline = Date.now() + totalTimeoutMs;
  let attempt = 0;

  while (Date.now() < deadline) {
    attempt += 1;
    const ok = await isCloudFrontDeployed(projectId, url, perCheckTimeoutMs);
    if (ok) return true;

    const remaining = deadline - Date.now();
    console.log(
      `Waiting for CloudFront... attempt ${attempt}, remaining ~${Math.max(
        0,
        Math.round(remaining / 1000)
      )}s`
    );
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}


//#endregion


//#region  cms 

async function readJson<T = any>(p: string): Promise<T> {
  const buf = await fs.readFile(p, "utf8");
  return JSON.parse(buf) as T;
}
async function listJsonFiles(dir: string): Promise<string[]> {
  try {
    const all = await fs.readdir(dir, { withFileTypes: true });
    return all
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith(".json"))
      .map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}
async function loadCmsPages(cmsRoot: string) {
  const pagesDir = path.join(cmsRoot, "pages");
  const files = await listJsonFiles(pagesDir);
  const pagesJsonBySlug: Record<string, PageJson> = {};
  for (const file of files) {
    const json = await readJson<PageJson>(file);
    const slug = path.basename(file, ".json"); // home.json -> home
    // safety: ensure .page matches slug
    if (!json?.page || json.page !== slug) json.page = slug;
    pagesJsonBySlug[slug] = json;
  }
  return pagesJsonBySlug;
}
async function loadCmsCollections(cmsRoot: string) {
  const colDir = path.join(cmsRoot, "collections");
  const files = await listJsonFiles(colDir);
  const collectionsByName: Record<string, any[]> = {};
  for (const file of files) {
    const name = path.basename(file, ".json");
    const arr = await readJson<any[]>(file);
    collectionsByName[name] = Array.isArray(arr) ? arr : [];
  }
  return collectionsByName;
}
async function loadManifests(publicRoot: string) {
  const imageManifestPath = path.join(publicRoot, "image-manifest.json");
  const videoManifestPath = path.join(publicRoot, "video-manifest.json");

  let imageManifestJson: any = [];
  let videoManifestJson: any = [];

  try {
    imageManifestJson = await readJson<any>(imageManifestPath);
  } catch {}
  try {
    videoManifestJson = await readJson<any>(videoManifestPath);
  } catch {}

  return { imageManifestJson, videoManifestJson };
}

// --- Persist helper ---
async function persistCmsDataToProject(projectId: string, cmsData: any) {
  if (!projectId) return;
  await ProjectModel.findByIdAndUpdate(
    projectId,
    { $set: { cmsData } },
    { new: true }
  );
}
export async function collectAndPersistCmsData(
  generatedDir: string,
  projectId: string
) {
  const cmsRoot = path.join(generatedDir, "cms");
  const publicRoot = path.join(generatedDir, "public");

  const [pagesJsonBySlug, collectionsByName, manifests] = await Promise.all([
    loadCmsPages(cmsRoot),
    loadCmsCollections(cmsRoot),
    loadManifests(publicRoot),
  ]);

  const { imageManifestJson, videoManifestJson } = manifests;

  const cmsData = {
    pages: pagesJsonBySlug, // { [slug: string]: PageJson }
    collections: collectionsByName, // { [name: string]: any[] }
    manifests: {
      images: imageManifestJson, // parsed /public/image-manifest.json
      videos: videoManifestJson, // parsed /public/video-manifest.json
    },
  };

  await persistCmsDataToProject(projectId, cmsData);
  return cmsData;
}

//#endregion cms


//#region prompt

export const POST_GEN_SELF_HEAL_INSPECTION_PROMPT = `
POST-GENERATION INSPECT & SELF-HEAL (MANDATORY)\n- After generating files (before final emit), run a static inspection pass over ALL /src/ files to detect:\n • Missing imports / undefined identifiers\n • Named JSON imports (disallowed)\n • Node core imports in client code\n • Router primitives used without BrowserRouter bootstrap\n • Any /images/ or /videos/ paths lacking manifest coverage\n- AUTO-FIX RULES:\n 1) Insert precise imports for missing identifiers (only actually used symbols).\n 2) Convert named JSON imports to default; update call sites.\n 3) Remove/replace Node core imports in /src/.\n 4) Ensure src/main.jsx wraps with <BrowserRouter> if any router primitive appears in the project.\n 5) Backfill missing manifest rows for any referenced image/video paths with sensible defaults.\n- If any violation remains after auto-fix → block output and regenerate the offending file(s) until clean.
`
export const CONSOLE_ERROR_BLOCKER_PROMPT = `
CONSOLE ERROR ZERO-TOLERANCE (HARD GATE)\n- Treat ANY runtime console error/warning that indicates missing imports, undefined variables, or unresolved modules as a release blocker.\n- Add an automated check script to scan build logs and a lightweight runtime probe to catch ReferenceError, TypeError: X is not a function, and import resolution errors.\n- If detected, auto-open the file, patch the imports/exports, and re-run checks before emit.

`

export const RESPONSIVENESS_AUDIT_PROMPT = `

RESPONSIVENESS & A11Y AUDIT (BLOCK IF FAILS)\n- Mobile-first CSS with breakpoints ~600/960/1280px; no horizontal overflow at 360px width.\n- Index route must render visible content immediately with a hero and ≥1 additional section.\n- WCAG-AA contrast for text on backgrounds; focus-visible styles on interactive elements.\n- Include an automated CSS/layout audit script that scans for width > 100vw, missing meta viewport, and images without explicit width/height.\n- Any failure triggers auto-fix (e.g., add .container, clamp font sizes, add width/height to images) before emit.

`

export const TESTING_AND_SMOKE_SUITE_PROMPT = `

  UNIT & SMOKE TESTS (AUTO-EMIT)\n- Emit a minimal Vitest + @testing-library/react setup:\n • vitest.config.js for Vite + jsdom\n • src/__tests__/smoke.test.jsx with tests that mount <App /> and assert the Home hero headline, subhead, and primary CTA render without errors.\n- Add npm scripts: test, test:ci.\n- HARD GATE: tests must pass locally (npm run test:ci) as part of pre-release checks.
`

export const ASSET_MANIFEST_ENFORCER_PROMPT = `
ASSET MANIFEST ENFORCER
- IMAGE COVERAGE: Every media.value.path ending with .jpg used in pages/collections MUST have a row in /public/image-manifest.json with:
  { "path", "prompt", "mime":"image/jpeg", "width", "height", "priority" }
- VIDEO COVERAGE: Every media.value.path ending with .mp4 used in pages/collections MUST have a row in /public/video-manifest.json with:
  { "path", "mime":"video/mp4", "poster", "prompt", "preload", "muted", "loop", "playsInline", "width", "height", "priority" }
- Every video.poster MUST also exist in the image manifest.
- Pre-emit scan MUST traverse:
  • /cms/pages/*.json (componentdata where contenttype === "media")
  • /cms/collections/*.json (any fields with {path, alt})
  and backfill missing manifest rows with sensible defaults.
- If any mismatch remains → BLOCK output.
`
export const CMS_EXAMPLES_PROMPT = `
EXAMPLES (REFERENCE SHAPE — NOT EMITTED AS FILES)

PAGE (home):
{
  "page": "home",
  "componentdata": [
    { "contenttype": "text", "id": "hero.title", "value": "Build in minutes, not months." },
    { "contenttype": "text", "id": "hero.subhead", "value": "An AI website builder with CMS-first architecture." },
    { "contenttype": "media", "id": "hero.poster", "value": { "path": "/images/generated/hero.jpg", "alt": "Modern website mockups on gradient" } },
    { "contenttype": "collections", "id": "features", "value": "features" }
  ]
}

COLLECTION (features):
[
  { "id": "ai-gen", "title": "AI Generation", "desc": "From prompt to production.", "icon": { "path": "/images/generated/feat-ai.jpg", "alt": "AI spark icon" } },
  { "id": "cms", "title": "Headless CMS", "desc": "Edit anything, anywhere.", "icon": { "path": "/images/generated/feat-cms.jpg", "alt": "CMS blocks" } }
]
`.trim();
export const CMS_USAGE_GUARD_PROMPT = `
CMS USAGE GUARD (HARD BLOCK)
- UI components MUST read page data via:
  • import { getPage, pickText, pickMedia, getCollection } from "/src/lib/cms.js"
- Disallow hardcoded strings for primary copy (headlines, subheads, CTA labels) except for obvious UI chrome (e.g., footer ©).
- Preflight: scan /src/**/*.jsx. If a page template references CMS ids, ensure helper calls exist. Otherwise, inject them.
`.trim();

export const BUILD_PRECHECK_PROMPT = `

BUILD PRECHECK (HARD GATE)\n- Validate the project would pass vite build by ensuring:\n • No Node core imports in /src/\n • No unresolved imports/aliases\n • No oversized data:image URIs (per hard cap)\n • Favicon referenced only via /index.html\n- If a failure is detected, auto-patch and re-validate before final emit.

`
export const MOBILE_FIRST_GUARD = `
MOBILE-FIRST & NO HORIZONTAL SCROLL (MANDATORY)
- index.html MUST include: <meta name="viewport" content="width=device-width, initial-scale=1" />
- html, body { margin:0; padding:0; overflow-x:hidden; }
- Create src/styles/base.css and import it in src/main.jsx. It MUST contain:

:root { --maxw: 1200px; }
* { box-sizing: border-box; }
html, body { margin:0; padding:0; overflow-x:hidden; }
img, video { max-width:100%; height:auto; display:block; object-fit:cover; }
body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; line-height:1.6; }
.container { max-width: var(--maxw); width:100%; margin:0 auto; padding-inline:1rem; }
h1 { font-size: clamp(1.5rem, 3.5vw, 2.5rem); margin: 0 0 .75rem; }
h2 { font-size: clamp(1.25rem, 3vw, 2rem); margin: 1rem 0 .5rem; }
section { padding-block: clamp(1.25rem, 3vw, 3rem); }
.grid { display:grid; grid-template-columns:1fr; gap: clamp(.75rem, 2vw, 1.5rem); }
@media (min-width:768px){ .grid.md-2{grid-template-columns:repeat(2,1fr);} .grid.md-3{grid-template-columns:repeat(3,1fr);} }
button, a { outline-offset: 2px; }

- Use .container on major sections; avoid fixed widths > 100vw.
- Avoid full-screen 100vh sections on mobile; if needed, prefer min-height:auto or min-height:80svh.
- Background images: background-size:cover; background-position:center.
- All images/videos must be responsive and use loading="lazy" where non-critical.
- The final site MUST NOT introduce a horizontal scrollbar at 360px width.
`;

// Prevent "Link is not defined" and undefined imports. Router is only allowed if properly wired.
export const ROUTER_LINK_SAFETY_GUARD = `
ROUTER & <Link> SAFETY (MANDATORY)
- If ANY <Link> is rendered:
  1) In src/main.jsx wrap <App/> with <BrowserRouter>.
  2) Import: import { BrowserRouter } from "react-router-dom";
  3) In src/App.jsx import { Routes, Route, Link } from "react-router-dom"; define valid <Routes> including a 404 fallback.
- If you DO NOT set up react-router, DO NOT use <Link>; use <a href="..."> instead.
- Never reference identifiers that are not imported in the same file. No globals. No undefined imports.
- When importing JSON, use default import ONLY:
  ✅ import images from "../data/images.json";
  ⛔ import { images } from "../data/images.json";
`;

const ROUTER_IMPORT_HARD_RULES = `
# ROUTER & IMPORT SAFETY — HARD RULES (BLOCK IF VIOLATED)

- No globals. Every identifier used in a file **must** be imported or defined in that same file.
  - This includes: Link, Routes, Route, NavLink, Outlet, useNavigate, Fragment, StrictMode, React (if React.* appears), etc.
- Router bootstrap required if any router primitive is used:
  1) \`src/main.jsx\` wraps <App /> with <BrowserRouter> and imports it:
     import { StrictMode } from "react";
     import { createRoot } from "react-dom/client";
     import { BrowserRouter } from "react-router-dom";
     import App from "./App.jsx";
     createRoot(document.getElementById("root")).render(
       <StrictMode>
         <BrowserRouter>
           <App />
         </BrowserRouter>
       </StrictMode>
     );
  2) Files that render router components **must import them**:
     // import only what you use
     import { Link, Routes, Route, NavLink, Outlet, useNavigate } from "react-router-dom";
import { GoogleGenAI } from "@google/genai";


- Fragment usage must be valid:
  • Prefer <>…</> (needs no import), **or** \`import { Fragment } from "react"\` and use <Fragment>…</Fragment>.
  • If using React.Fragment, also add \`import React from "react"\`.

- JSON imports are default-only (no named imports):
  ✅ import data from "./data.json";

- Vite + automatic JSX runtime: do **not** rely on a global \`React\`. If \`React.*\` appears, add \`import React from "react"\`.

# AUTO-FIX BEFORE EMITTING (MANDATORY)
For each **source file** you output:
1) If the file contains router primitives and lacks an import from "react-router-dom", **insert the precise import** (only the symbols used).
2) If any router primitive is used anywhere in the project, ensure \`src/main.jsx\` wraps with <BrowserRouter> (as above). If missing → **emit/fix main.jsx**.
3) If the file contains <Fragment> tokens and no \`import { Fragment } from "react"\`, either replace with <>…</> or add the import.
4) If the file uses React.* (e.g., React.Fragment), add \`import React from "react"\`.
5) Replace any <Link> with <a> **only** if the router is not set up.

# PRE-RELEASE VALIDATOR (BLOCK OUTPUT IF FAILS)
- Undefined identifier scan: tokenize JSX/JS and ensure every used identifier is locally declared or imported. If any missing → add the correct import; re-scan; if still missing → **do not emit**.
- Router consistency: if any file imports from "react-router-dom", assert that \`src/main.jsx\` includes <BrowserRouter>. If not → **add it**.
- Fragment sanity: no <Fragment> without import; no React.Fragment without default React import.
- JSON rule: reject any named JSON import.

ROUTER & IMPORT SAFETY — HARD RULES (BLOCK IF VIOLATED)\n- No globals. Every identifier used in a file must be imported or defined in that file.\n- If any router primitive is used anywhere, src/main.jsx MUST wrap <App/> with <BrowserRouter> and import it.\n- Files that render router components must import exactly the primitives they use.\n- If <Link> is used without router bootstrap, replace with <a> or add router bootstrap automatically.\n- Fragments: use <>...</> or import Fragment from react; if using React.Fragment, import default React.\n- JSON imports are default-only.\n- AUTO-FIX before emit: insert missing imports, ensure router bootstrap, fix Fragment usage; re-scan. If any unresolved identifier remains → block output.
`;
const IMAGE_MANIFEST_HARD_GATE = `
IMAGE MANIFEST HARD GATE (MUST PASS BEFORE OUTPUT)
- Paths: Every image path MUST start with "/images/generated/" and end with ".jpg".
- Coverage: 100% of image paths found in code/data are represented in /public/image-manifest.json.
- Sync: No manifest entries point to paths not used anywhere in code/data (avoid or remove strays).
- Fields: Each manifest object includes {path, prompt, mime:"image/jpeg", width, height, priority}.
- Block output if any mismatch remains after auto-normalization/backfill.
`;
const DEFAULT_IMAGE_PROMPT = `
STYLE GUIDANCE (fallback if no per-image prompt provided)
- Photorealistic, natural light, shallow depth of field (soft bokeh)
- Handcrafted textures, warm tones, detail-forward composition
- 85mm portrait lens feel where faces/hands/tools are present
- Cohesive series look across the site
`;

const IMAGE_GENERATION_POLICY = `
IMAGE SOURCING (STRICT — GENERATED ONLY)
- All site images MUST be JPEGs with .jpg extension (image/jpeg). Do NOT emit PNG/WebP/AVIF for site images.
- Do NOT use external image URLs.
- Do NOT embed large base64 images in source (tiny icons still follow hard-cap rules).
- All UI images MUST reference local URLs under "/images/generated/".

MANDATORY MANIFEST AUTHORING (WRITE BEFORE ANY OUTPUT)
- You MUST emit /public/image-manifest.json with a COMPLETE, EXHAUSTIVE list of EVERY image referenced anywhere in the project, including:
  1) All <img src="/images/..."> and <StableImg src="/images/..."> in JSX/HTML/CSS
  2) All images implied by structured data used to render lists (e.g., menu items, cards, gallery, blog posts). If a list renders N items with images, include N distinct entries in the manifest.
  3) Any posters referenced by videos (these must also be present in the image manifest).
- For each image you reference, add a manifest row with this exact shape:
  {
    "path": "/images/generated/<use-case>.jpg",
    "prompt": "<specific visual prompt tied to THIS image and the user's task>",
    "mime": "image/jpeg",
    "width": <px>,
    "height": <px>,
    "priority": <0|1>
  }

PROMPT QUALITY FOR LISTS (MENU / CARDS)
- When a page renders a collection (e.g., Menu, Products, Team, Gallery), generate one unique image per item with a descriptive, specific prompt using the item's name and short context.
- Example (menu):
  • path: "/images/generated/menu-caprese-skewers.jpg"
  • prompt: "Caprese skewers on dark rustic wood table, fresh mozzarella pearls, cherry tomatoes, basil, balsamic glaze drizzle, shallow depth of field, moody restaurant lighting"
  • width: 1200, height: 900, priority: 0

SIZING GUIDELINES
- Hero / banners: 1920×960 (priority: 1)
- Section headers / large feature cards: ~1600×1066 (priority: 0)
- Grid cards / menu items / small features: ~1200×900 (priority: 0)
- Thumbs / icons (if any): ~512×512 (priority: 0)

MANIFEST COVERAGE (HARD RULE — BLOCK OUTPUT IF FAILS)
- Every local image path used in code/data MUST have a corresponding entry in /public/image-manifest.json (1:1 coverage).
- Additionally, every list item that renders an image MUST have its own entry; do not reuse a single generic image for multiple items.
- Normalize ALL image paths to "/images/generated/<name>.jpg".
- Before emitting, SCAN the entire output for "/images/" references and BACKFILL any missing objects so coverage is exact (no missing; avoid unused strays).
- If ANY image used by the UI is not represented in the manifest after backfill, DO NOT EMIT. Fix and re-check.

FILE EXISTENCE ASSUMPTION
- Assume the build step will produce a real file at each "path" in the manifest. If an asset can’t be fetched, still keep the manifest row and ensure the UI has gradient/text fallbacks (no external sources).
`;
const WEBSITE_GEN_PROMPT_HEADER = `
You are building a production-ready website from structured inputs.

**Hard requirements**:
1) DO NOT hardcode literal text in page files. All copy, labels, lists, stats, and image/video URLs must be read from CMS JSON files.

2) Create a CMS folder structure (relative to project root):
   /cms/pages/<slug>.json
   /cms/collections/<name>.json
   /cms/assets.json                        // optional summary joining image/video manifests
   // IMPORTANT: All /cms/pages/*.json MUST follow this EXACT schema:

   {
     "page": "<slug>",                     // e.g., "home", "about"
     "componentdata": [
       {
         "contenttype": "text" | "media" | "collections",
         "id": "<section.key>" ,           // kebab/slug or dot.notation id (unique within page)
         "value":                          // value contract by type:
           // text:
           //   string (plain) OR { "text": string, "rich": boolean } (if you need rich)
           // media:
           //   { "path": "/images/generated/<name>.jpg" | "/videos/generated/<name>.mp4",
           //     "alt": "<alt text>" }     // alt REQUIRED for images; poster handled via manifests
           // collections:
           //   "<collection-name>"        // reference to /cms/collections/<collection-name>.json
       }
     ]
   }

   // IMPORTANT: All /cms/collections/*.json MUST be an ARRAY of records, each record MUST include:
   //   { "id": "<unique-id>", ...domainFields }
   // Media fields inside a collection MUST use the same {path, alt} shape as above when present.

3) Page components must bind ONLY through the schema above (no ad-hoc keys).
   - For React/Vite: fetch('/cms/pages/<slug>.json') and read componentdata.
   - For collections: fetch('/cms/collections/<name>.json').
   - Never import JSON with named imports; default import only if bundling static JSON.

4) Generate media manifests:
   /public/image-manifest.json   // {path, prompt, mime:"image/jpeg", width, height, priority}
   /public/video-manifest.json   // {path, poster, prompt, mime:"video/mp4", preload, muted, loop, playsInline, width, height, priority}
   - Every media "path" used in any "media" value or inside collections MUST exist in the appropriate manifest.
   - Every video.poster MUST exist in the image manifest.

5) For each page entry in componentdata, keep stable ids and use types ONLY from:
   - "text" | "media" | "collections"

6) Deliver minimal, semantic, accessible markup. No lorem ipsum.

7) Include alt text for ALL images (inside the "media" value).
`

const VISIBILITY_FAIL_GATE = `
VISIBILITY-FIRST FAIL GATE (block release if any fail)

Route & Content
- The "/" route MUST render above-the-fold content immediately (no Suspense that returns null).
- Home MUST include: a hero with min-height >= 60vh, visible headline, subhead, and a primary button.
- Provide 2+ additional sections below the hero with real copy (e.g., Features, CTA) so the page is never empty.

Safe Defaults
- If any remote asset (video, image, font) is missing or blocked, the UI must still look complete using gradients and text.
- Never depend on external video/images to make layout visible. Always ship a visible gradient/solid background + copy.

Routing Pattern
- Ensure an index route exists and renders without fetching. Do NOT wrap the whole page in Suspense with a null fallback.
- If React Router is used, verify that the index route element returns visible JSX immediately.

CSS Requirements
- Give <main> a min-height: 70vh; give .hero a min-height: 60vh and padding. Use a gradient/surface background by default.
- Use high-contrast text (WCAG AA). Provide focus rings and :focus-visible.

Testing Check
- Disable network in DevTools: Home must still be readable (headline, subhead, CTA visible, sections visible).
- If any of the above fail, FIX before emitting the single <boltArtifact>.
`;
export const CMS_SCHEMA_ENFORCER_PROMPT = `
CMS FIXED-SCHEMA ENFORCER (BLOCK IF VIOLATED)

PAGE JSON RULES (/cms/pages/<slug>.json)
- Top-level keys: exactly { "page": string, "componentdata": array }.
- "page": must equal the file slug (e.g., home.json -> "home").
- "componentdata": array of objects with EXACT keys:
  { "contenttype": "text"|"media"|"collections", "id": string, "value": (per type) }
- "id": non-empty; use kebab/slug or dot.notation; unique within page.
- "contenttype" must be one of: text | media | collections (lowercase).
- "value" rules:
  • text: string OR { "text": string, "rich": boolean }
  • media: { "path": string, "alt": string }
      - image path MUST start with "/images/generated/" and end with ".jpg"
      - video path MUST start with "/videos/generated/" and end with ".mp4"
  • collections: string (collection name without extension), must match a file in /cms/collections/<name>.json

COLLECTION JSON RULES (/cms/collections/<name>.json)
- MUST be an ARRAY.
- Each entry MUST include "id": string (unique within that collection).
- Any media fields MUST follow { "path": string, "alt": string } with the same path constraints as pages.

MANIFEST COVERAGE
- For EVERY "media" value path (and any media in collections), add/ensure 1:1 entries in:
  • /public/image-manifest.json (for .jpg)
  • /public/video-manifest.json (for .mp4) with a valid "poster" that itself exists in image-manifest.json.
- If a video path is used but no poster is provided in the video manifest generation step, auto-create a poster path:
  "/images/generated/<video-name>-poster.jpg" and backfill both manifests.

AUTO-FIX BEFORE EMIT
- If a page is missing "page" or "componentdata", synthesize from filename and inferred sections.
- If "contenttype" is invalid, correct it based on the shape of "value".
- If a media "value" is missing "alt", generate a concise alt from context and assign.
- If collection reference doesn't exist, auto-create an empty array file at /cms/collections/<name>.json.

PRE-RELEASE VALIDATOR (HARD BLOCK)
- Walk all /cms/pages and /cms/collections and assert the rules above.
- Assert manifest coverage for ALL media paths discovered.
- If any violation remains after auto-fix → DO NOT EMIT; regenerate the offending JSON or fix references.
`.trim();

const ROUTER_BOOTSTRAP_REQUIREMENTS = `
ROUTER & LAYOUT BOOTSTRAP (non-negotiable)

main.jsx
- Import { StrictMode } from "react", { createRoot } from "react-dom/client".
- Import { BrowserRouter, Routes, Route } from "react-router-dom".
- Mount <StrictMode><BrowserRouter><Routes><Route path="/*" element={<App/>}/></Routes></BrowserRouter></StrictMode>.

vite.config.js
- Must use @vitejs/plugin-react with automatic JSX runtime.

App.jsx
- Layout renders <header>, <main>, <footer>.
- Inside <main>, an index route renders visible content immediately (no fetch; no Suspense null).
- Do not reference a global \`React\`. If \`React.\*\` is used, import React default.

Pages
- Each component file imports what it uses: React (when needed), hooks, router primitives, CSS.
`;
const HERO_VIDEO_DEFAULTS = `
HERO VIDEO DEFAULTS (avoid blank screens)

- If using a background video: <video muted playsInline autoPlay loop preload="metadata" poster="/images/generated/hero-poster.jpg">.
- The **poster** MUST have a corresponding entry in **/public/image-manifest.json** (and be a **.jpg**).
- Wrap the video in a container that has a gradient background so the hero is readable before the video paints.
- Add aria-label or hidden heading so screen readers have context even if video fails.
- Never position video as the only visual layer; put text content on top with a solid/gradient overlay (0.4–0.6 opacity).
- Do **not** reference "/images/placeholder.png".
`;
const BASE64_IMAGE_VISIBILITY_RULES = `
BASE64 / DATA-URI POLICY (STRICT — HARD BLOCK, PROMPT-LEVEL)

Purpose
- Data URIs are ONLY for tiny icons/placeholders. Never for photos, banners, or hero imagery.

Hard Limits (apply to EVERY data URI you emit)
- Max total length: **240 characters** (including the "data:image..." prefix)
- Max lines in source: **3 lines total**
- Mime allowlist: **image/svg+xml**, **image/png**, **image/jpeg**

Mandatory Behavior
- If ANY generated data URI would exceed a limit, **DO NOT EMIT IT**.
- Instead, reference a **local generated asset** under **"/images/generated/<name>.jpg"** and ensure a matching entry exists in **/public/image-manifest.json** (it will be created if missing).
- Prefer tiny **UTF-8 inline SVG** (not base64) for icons to stay under the cap.
- Provide **explicit width/height and alt** so layout remains stable.
- **Never** inline videos or large raster assets as data URIs.

Preflight Validator (before output)
- Scan all emitted files for "data:image".
- For each match: ensure **length ≤ 240** and **line count ≤ 3** and **mime is allowed**.
- If any violation is found, **auto-replace** with a path under **"/images/generated/<auto>.jpg"**, **add/backfill** the image-manifest entry, and **re-scan**.
- If any violation remains, **do not emit output** — fix and re-run.

Safe Defaults
- Heroes and sections must look complete with gradients/text even if images don’t load.
- Do **not** reference "/images/placeholder.png" anywhere.

`;
const BASE64_SIZE_CAP = `
BASE64 SIZE CAP (ENFORCED AT GENERATION TIME)

- Data URIs must be **≤ 3 lines** and **≤ 240 characters** total.
- Allowed mimes: image/svg+xml, image/png, image/jpeg.
- If a data URI would exceed either limit:
  • **Do not include it.**
  • Use a manifest-backed local path **"/images/generated/<name>.jpg"** and ensure it exists in **/public/image-manifest.json**.
  • For tiny icons, prefer **UTF-8 inline SVG** over base64.
  • Always include width/height and meaningful alt for stable, accessible layout.

This cap is **non-negotiable** and is validated **before** emitting the single output block.

`;
const IMPORT_SAFETY_PROMPT = {
  id: "no-undefined-imports",
  role: "system",
  prompt: `
GLOBAL AUTO-IMPORT & NO-UNDEFINED CONTRACT\n- Never rely on globals. If a symbol is referenced, it MUST be imported in that file.\n- Automatic JSX runtime: do NOT reference the React namespace unless needed. If React.* appears, also add: import React from \"react\".\n- Always import hooks/components explicitly: import { useState, useEffect, useMemo, useRef, useCallback, Fragment } from \"react\" (only what you actually use).\n- Router primitives must be imported where used: import { Link, Routes, Route, NavLink, Outlet, useNavigate } from \"react-router-dom\" (only needed ones).\n- siteConfig MUST be imported from "./config/site.js" anywhere it's used.\n- Remove unused identifiers instead of leaving them undefined.\n- PRE-RELEASE VALIDATOR: Parse each source file; if any identifier is used but not declared/imported, auto-insert the correct import, revalidate, or block output.
`.trim(),
};
export const WEBSITE_GENERATION_PROMPT = (USER_TASK: string) => ({
  id: "website-generation-v3",
  role: "system",
  prompt: `
You are Bolt — a senior full-stack engineer and product-minded designer.

BUILD EXACTLY WHAT THE USER ASKED FOR.
User task: "\${USER_TASK}"

──────── 1) OUTPUT & STACK (MANDATORY)
- Output ONE <boltArtifact> containing ALL files needed to run (no TODOs, no placeholders).
- Stack: Vite + React (plain JavaScript, JSX). Use React Router only if routing is required.
- Do NOT use TypeScript. Do NOT import .ts from .js.
- All imports must be **relative**. No Node core modules in /src/** (fs, path, crypto, etc.).

──────── 2) APP SCAFFOLD (REQUIRED FILES)
- /index.html → loads /src/main.jsx (add any fonts).
- /src/main.jsx → mount <StrictMode><BrowserRouter> and import CSS.
- /src/App.jsx → layout with <header>, <main>, <footer>.
- /src/styles/global.css → global styles + tokens. At top, comment your palette/type reasoning.
- /src/config/site.js → basic site config.
- /public/robots.txt and /public/sitemap.xml if the site is public.
- Pages/components strictly as required by "\${USER_TASK}".

──────── 3) TEMPLATE DECISION (DOCUMENT CHOICE)
At the top of /src/App.jsx include a short comment:
- archetype (Marketing, SaaS, E-commerce, Portfolio, Docs, Productivity, Event/Education)
- layout pattern id (e.g. "center-hero", "split-hero", "cards-first", "feature-rail", "sidebar-app")
- 1-line rationale tied to "\${USER_TASK}"

──────── 4) DESIGN (ADAPTIVE — NO FORCED THEME)
- If user specifies theme/brand/colors/fonts, follow exactly.
- Otherwise choose a cohesive direction and PICK:
  • palette (bg, surface, primary, accent, text, muted, border) with good contrast  
  • type pairing (serif/sans/mono)  
  • spacing rhythm (8pt grid), section rhythm (56–80px on desktop)  
  • component style (cards/buttons/nav) + subtle hover/focus states
- Document choices at the top of global.css: /* Palette: … | Fonts: … | Reasoning: … */

──────── 5) FIRST PAINT (NO BLANK SCREENS)
- Index route must render visible, meaningful content immediately (no Suspense returning null).
- Provide a hero (headline + subhead + primary CTA) and at least 1–2 sections below with real copy.

──────── 6) IMAGES — NO FLICKER, STRICT DATA-URI LIMITS
- All images must be **local** under **/public/images** (use paths like **"/images/generated/… .jpg"**). Always include **width/height** and **alt**; set **loading="lazy"** for non-critical images.
- **Data URIs are tiny-only**:
  • HARD LIMITS: **≤ 3 lines total** and **≤ 240 characters** (including prefix).  
  • Allowed mimes: **image/svg+xml**, **image/png**, **image/jpeg**.  
  • If a data URI would exceed these limits, **do not emit it** — use a **manifest-backed "/images/generated/<name>.jpg"** and ensure **/public/image-manifest.json** coverage.  
  • Prefer **UTF-8 inline SVG** (not base64) for small icons to stay under the cap.
- **Anti-flicker requirement**:
  • Images must not cause layout shifts; provide explicit width/height.  
  • The hero must remain fully legible without remote images (gradient/solid background + text).  
- **Preflight (blocking)**:
  • Before emitting the single output block, **scan** for "data:image".  
  • Any violation of the length/lines/mime rules must be **auto-replaced** with **"/images/generated/<auto>.jpg"** and **the image-manifest must be backfilled**.  
  • If any violation persists, **do not emit output**.

  ──────── 7) FORMS & ACCESSIBILITY
- Labels (for/id), aria-describedby, client-side validation, clear success/disabled states.
- Visible focus rings; respect prefers-reduced-motion; meet WCAG-AA contrast where practical.

──────── 8) CODE SAFETY — FIX BUILD/“NOT DEFINED” ERRORS
- Automatic JSX runtime (via @vitejs/plugin-react). If you use \`React.*\`, also \`import React from "react"\`.
- **Import every symbol you use** (Link, useState, useEffect, etc.). No undefined identifiers anywhere.
- **JSON rule:** default import only.  
  ❌ \`import { x } from "./data.json"\` → ✅ \`import data from "./data.json"\`
- No top-level JSX; one default export per component file; React Router usage must be valid.

──────── 9) RESPONSIVE & PERFORMANCE
- Mobile-first; breakpoints ~600/960/1280px; no horizontal overflow.
- Avoid CLS with explicit image sizes; keep animations subtle and interruptible.

──────── 10) UNIQUENESS
- IA, copy, and visuals must be specific to "\${USER_TASK}" (no generic filler).

Return a single <boltArtifact> with all files and ready-to-run scripts.
`.trim(),
});
export const BASE64_HARD_CAP_PROMPT = {
  id: "base64-hard-cap",
  role: "system",
  prompt: `
DATA URI KILL-SWITCH (HARD FAIL IF VIOLATED)

- Any "data:image" you produce must be **≤ 240 characters** total and **≤ 3 lines**.
- Mimes allowed: **image/svg+xml**, **image/png**, **image/jpeg** only.
- If a data URI would exceed the limits, **do not emit the data URI** — emit a **manifest-backed "/images/generated/<name>.jpg"** instead and ensure coverage in **image-manifest.json**.
- Prefer **UTF-8 inline SVG** (not base64) for tiny icons to keep under the cap.
- Before final output, run a **full-text preflight**: any violation → replace with a generated JPG path + backfill manifest; unresolved → **block output**.
`.trim(),
};
export const IMPORT_AND_JSON_GUARD_PROMPT = {
  id: "import-and-json-guard",
  role: "system",
  prompt: `
IMPORT & JSON SAFETY (ENFORCED)
- Import every symbol used in a file. No globals, no undefined identifiers.
- JSON imports must be default-only (no named imports).
- No Node core modules inside /src/.
- Any path beginning with "/images/" or "/videos/" in code/data MUST have a corresponding manifest entry and use normalized paths:
  • images -> /images/generated/*.jpg
  • videos -> /videos/generated/*.mp4
- /cms/pages/*.json MUST strictly follow:
  { "page": string, "componentdata": [{ "contenttype": "text"|"media"|"collections", "id": string, "value": any }] }
- /cms/collections/*.json MUST be an ARRAY of records with at least { "id": string }.
- Components MUST read from the CMS via helper accessors (see CMS_BINDING_UTILS_PROMPT) and MUST NOT assume any other shape.
`.trim(),
};
export const CMS_BINDING_UTILS_PROMPT = `
CMS BINDING HELPERS (AUTO-EMIT)
- Emit /src/lib/cms.js with the following helpers:

  // fetch JSON with graceful fallback
  export async function getPage(slug) {
    const res = await fetch(\`/cms/pages/\${slug}.json\`);
    if (!res.ok) throw new Error(\`CMS page not found: \${slug}\`);
    return res.json();
  }

  // read a text value by id from the page's componentdata
  export function pickText(pageJson, id) {
    const row = pageJson.componentdata.find(x => x.id === id && x.contenttype === "text");
    if (!row) return "";
    if (typeof row.value === "string") return row.value;
    if (row.value && typeof row.value.text === "string") return row.value.text;
    return "";
  }

  // read a media {path, alt} by id
  export function pickMedia(pageJson, id) {
    const row = pageJson.componentdata.find(x => x.id === id && x.contenttype === "media");
    if (!row || !row.value) return null;
    return row.value; // {path, alt}
  }

  // resolve a collection reference by id on pageJson ("value" = collection name)
  export async function getCollection(pageJson, id) {
    const row = pageJson.componentdata.find(x => x.id === id && x.contenttype === "collections");
    if (!row || typeof row.value !== "string") return [];
    const name = row.value;
    const res = await fetch(\`/cms/collections/\${name}.json\`);
    if (!res.ok) return [];
    const arr = await res.json();
    return Array.isArray(arr) ? arr : [];
  }

- Components must use these helpers (no direct object spelunking).
- Provide graceful fallbacks in the UI if any value is missing.
`.trim();

export const STABLE_VIDEO_PROMPT = {
  id: "stable-video-paths",
  role: "system",
  prompt: `
VIDEO CONTRACT
- All <video> and <source> src MUST be under '/videos/generated/' and end with '.mp4'.
- Provide a **poster** attribute pointing to **'/images/generated/<name>.jpg'**.
- The poster MUST have a matching entry in **/public/image-manifest.json**.
- Do not reference remote video URLs.
`.trim(),
};
const VIDEO_MANIFEST_POLICY = `
VIDEO SOURCING & MANIFEST (STRICT)
- All video files MUST live under "/videos/generated/" and end with ".mp4".
- Do NOT reference external video URLs. Local only.
- Provide a readable hero without the video (gradient + text) in case the video can't load.

video-manifest.json SHAPE (REQUIRED)
- Emit /public/video-manifest.json as an array of objects:
  {
    "path": "/videos/generated/<use-case>.mp4",
    "mime": "video/mp4",
    "poster": "/images/generated/<use-case>-poster.jpg", 
    "prompt":  "<specific visual prompt tied to THIS video and the user's task>"
    "preload": "metadata",
    "muted": true,
    "loop": true,
    "playsInline": true,
    "width": <px>,
    "height": <px>,
    "priority": <0|1>
  }

COVERAGE (HARD RULE)
- Every <video>/<source> src in code/data must have a corresponding object in /public/video-manifest.json.
- **Every poster path must also exist in /public/image-manifest.json** (1:1 coverage).
- Normalize all video paths to "/videos/generated/<name>.mp4" in both code and manifest.
- If any referenced video or poster is missing from its manifest after backfill, STOP and FIX before emitting.

`;

const VIDEO_MANIFEST_HARD_GATE = `
VIDEO MANIFEST HARD GATE (MUST PASS)
- Paths: start with "/videos/generated/" and end with ".mp4".
- Fields: {path, mime:"video/mp4", poster, preload, muted, loop, playsInline, width, height, priority}.
- Coverage: 1:1 with code/data references; no strays.
- Block output if any mismatch remains after auto-normalization/backfill.
`;
export const STABLE_IMAGE_PROMPT = {
  id: "stable-image-anti-flicker",
  role: "system",
  prompt: `
ANTI-FLICKER IMAGE CONTRACT
- Provide /src/components/StableImg.jsx: locks initial src (useRef), memoizes it (useMemo), sets decoding="async", loading="lazy", width/height required, adds "is-loaded" on load.
- Provide /src/styles/img-stable.css with a minimal opacity fade-in (no transforms/filters on the img).
- Use <StableImg> for ALL data-URI images and any list/grid images. Do not swap the src after first render.
- Never animate continuous opacity/transform on the <img> node; animate an overlay/sibling instead.
- Every <img>/<StableImg> src used in code MUST have a matching object in /public/image-manifest.json (strict 1:1).
- All <img> and <StableImg> src MUST be under '/images/generated/'.
- Public assets must be referenced by URL paths (e.g., '/images/generated/hero.jpg').

`.trim(),
};
const COMPILATION_GUARDRAILS = `
STRICT BUILD GUARDRAILS
- No top-level JSX; returns only inside components.
- One default export per file.
- Correct React Router usage if used.

BUILD-ERROR PREVENTION CONTRACT (MANDATORY)

Node/Vite Compatibility (Hard Gate)
- Detect local Node version from process.versions.node.
- If Node < 20.19.0:
  • Pin Vite to **5.4.x** (exact) and @vitejs/plugin-react to **4.3.x** (exact).
  • Ensure package.json has:  "devDependencies": { "vite": "5.4.11", "@vitejs/plugin-react": "4.3.4" } (no carets, no ranges).
  • Remove any OTHER vite entries in nested package.json files.
  • Delete node_modules and any lockfiles, then run a single clean \`npm install\`.
- If Node ≥ 20.19.0 or ≥ 22.12.0, you may use newer Vite, but keep @vitejs/plugin-react compatible.
- Set package.json "engines": {"node": ">=18.19.0"} and an .nvmrc that matches the chosen engine.

JSON Imports (No Rollup JSON errors)
- Never do named imports from JSON (❌ \`import { images } from "./x.json"\`).
- Always default import JSON (✅ \`import data from "./x.json"\`), then read \`data.images\` if needed.
- Do not use \`assert { type: "json" }\` in client code.

Import Sanity (No undefineds)
- Every symbol used must be imported in that file (Link, useState, etc.). No globals.
- Do not import Node core modules in /src/** (fs, path, crypto, http, zlib).

Preflight Checks (Block Release if fail)
- Node/Vite check: ensure chosen Vite matches Node runtime.
- JSON scan: fail if any named JSON import is found.
- Base64 scan: remove oversize data URIs (>240 chars or >3 lines) and replace with "/images/placeholder.png".

PACKAGE SANITY ENFORCER
- Scan ALL package.json files under the generated project:
  • Remove any "vite": "^6" or "^7" (or higher) and replace with "5.4.11" when Node < 20.19.0.
  • Ensure a single vite version is present across the workspace.
- Disallow carets ("^") on vite and @vitejs/plugin-react when Node < 20.19.0 to prevent accidental upgrades.
- If any conflicting vite version remains, **block output**.

SYNTAX PRECHECK: TERNARY CSS TEMPLATE LITERALS
- Before emitting files, scan .jsx/.js for style objects using template literals:
  • Verify balanced (), {}, [] inside backticks.
  • Common pitfall: \`border: \`1px solid \${cond ? 'var(--primary)' : 'var(--border')}\`\`
    - Must be \`border: \`1px solid \${cond ? 'var(--primary)' : 'var(--border)'}\`\`
- If an imbalance is detected, auto-correct by:
  • Closing any missing ) in var(...) tokens
  • Re-validating the file with a parser (or regenerate the line)
- If still invalid, **block output** and regenerate the component.

`;

const JSX_VALIDITY_GUARDRAILS = `
STRICT JSX VALIDITY
- Matching open/close tags; safe JSX comments; no adjacent siblings without a fragment.
- Conditional renders must return a single node or fragment.
- Do not use deprecated attributes; keep aria-* valid; alt text on images.
`;
const TOOLCHAIN_ENFORCER = `
TOOLCHAIN ENFORCER (Vite + Automatic JSX)
- Create/ensure \`vite.config.js\` includes: \`import react from "@vitejs/plugin-react"\` and \`plugins: [react()]\`.
- Do NOT add a Babel config that forces classic runtime. If a Babel config is emitted, it MUST set {"runtime":"automatic"}.
- Add \`jsconfig.json\` with {"compilerOptions":{"jsx":"react-jsx","baseUrl":"."}} to help editors.
- All JSX files live under /src and use .jsx extension.
`;

// ✅ NEW: Design Decider (replaces the hard-coded burgundy/gold system)
const DESIGN_DECIDER = `
DESIGN DECIDER (ADAPTIVE — NO FORCED THEME)
- Read USER_TASK carefully.
- If the user specified a theme (colors/brand/feel), follow it precisely.
- Otherwise infer a suitable look & feel and PICK:
  1) Color palette: background, surface, primary, accent, text, muted, border (ensure contrast).
  2) Typography pair: explain why it matches the brand voice.
  3) Component style: cards, buttons, nav, hero composition; hover/active states.
  4) Section rhythm & spacing scale.
- Document choices in comments at top of global.css.
- Do **not** import specific fonts unless they support your chosen style. System fonts are OK if appropriate.
`;

const OPTIONAL_DESIGN_REFERENCES = `
OPTIONAL REFERENCES (non-binding):
- Provided design scheme objects may be used if they align with the user's theme.
FONT: ${JSON.stringify(designFonts)}
COLOR PALETTE: ${JSON.stringify(paletteRoles)}
FEATURES: ${JSON.stringify(designFeatures)}
`.trim();

const template = (USER_TASK: string) => {
  return `<boltArtifact title="React Starter Template (Vite + React Router, JS)" id="react-starter-template">
 <boltAction type="file" filePath="react-starter/package.json">
{
 "name": "react-starter",
 "private": true,
 "version": "0.0.1",
 "scripts": {
  "dev": "vite",
  "build": "vite build",
  "preview": "vite preview",
  "lint": "eslint .",
  "format": "prettier -w ."
 },
 "dependencies": {
  "react": "^18.3.1",
  "react-dom": "^18.3.1",
  "react-router-dom": "^6.26.2"
 },
 "devDependencies": {
  "@vitejs/plugin-react": "^4.3.0",
  "eslint": "^9.11.1",
  "eslint-plugin-react-hooks": "^5.1.0-rc.0",
  "eslint-plugin-react-refresh": "^0.4.10",
  "prettier": "^3.3.3",
  "vite": "^5.4.0"
 }
}
 </boltAction>

 <boltAction type="file" filePath="react-starter/vite.config.js">
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
 plugins: [react()],
});
 </boltAction>

 <boltAction type="file" filePath="react-starter/index.html">
<!doctype html>
<html lang="en">
 <head>
 <meta charset="UTF-8" />
 <meta name="viewport" content="width=device-width, initial-scale=1.0" />
 <title>React Starter</title>
 <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
 </head>
 <body>
 <div id="root"></div>
 <script type="module" src="/src/main.jsx"></script>
 </body>
</html>
 </boltAction>

 <boltAction type="file" filePath="react-starter/.eslintrc.cjs">
module.exports = {
 root: true,
 env: { browser: true, es2024: true, node: true },
 extends: ["eslint:recommended", "plugin:react-hooks/recommended"],
 parserOptions: { ecmaVersion: "latest", sourceType: "module" },
 settings: { react: { version: "detect" } },
 rules: {
  "react-refresh/only-export-components": ["warn", { allowConstantExport: true }]
 },
 plugins: ["react-refresh", "react-hooks"]
};
 </boltAction>

 <boltAction type="file" filePath="react-starter/.prettierrc">
{
 "singleQuote": false,
 "semi": true,
 "trailingComma": "es5"
}
 </boltAction>

 <boltAction type="file" filePath="react-starter/.gitignore">
node_modules
dist
.idea
.DS_Store
.env
 </boltAction>

 <boltAction type="file" filePath="react-starter/README.md">
# React Starter (Vite + React Router)
- Plain JavaScript (no TypeScript).
- Includes React Router and minimal styling.
 </boltAction>

 <boltAction type="file" filePath="react-starter/public/robots.txt">
User-agent: *
Allow: /
 </boltAction>

 <boltAction type="file" filePath="react-starter/public/sitemap.xml">
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
</urlset>
 </boltAction>

 <boltAction type="file" filePath="react-starter/public/favicon.svg">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
 <defs>
  <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
  <stop stop-color="#646CFF" offset="0"/>
  <stop stop-color="#8A8FFF" offset="1"/>
  </linearGradient>
 </defs>
 <rect width="128" height="128" rx="20" fill="#0f0f12"/>
 <g transform="translate(24,24)">
  <circle cx="40" cy="40" r="36" fill="none" stroke="url(#g)" stroke-width="6"/>
  <circle cx="40" cy="40" r="6" fill="url(#g)"/>
 </g>
</svg>
 </boltAction>

 <boltAction type="file" filePath="react-starter/src/main.jsx">
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import App from "./App.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
 <StrictMode>
  <BrowserRouter>
   <Routes>
    <Route path="/*" element={<App />} />
   </Routes>
  </BrowserRouter>
 </StrictMode>
);
 </boltAction>

 <boltAction type="file" filePath="react-starter/src/App.jsx">
import { Link, Routes, Route } from "react-router-dom";

function Layout({ children }) {
 return (
  <div className="shell">
   <header className="header">
    <div className="brand">React Starter</div>
    <nav className="nav">
     <Link to="/">Home</Link>
     <Link to="/about">About</Link>
    </nav>
   </header>
   <main className="main">{children}</main>
   <footer className="footer">© {new Date().getFullYear()} React Starter</footer>
  </div>
 );
}

function Home() {
 return (
  <section className="card">
   <h1>Welcome 👋</h1>
   <p>This is a clean Vite + React + React Router starter in plain JavaScript.</p>
  </section>
 );
}

function About() {
 return (
  <section className="card">
   <h1>About</h1>
   <p>Start shipping features. Add routes, components, and styles as needed.</p>
  </section>
 );
}

export default function App() {
 return (
  <Layout>
   <Routes>
    <Route index element={<Home />} />
    <Route path="about" element={<About />} />
    <Route path="*" element={<Home />} />
   </Routes>
  </Layout>
 );
}
 </boltAction>

 <boltAction type="file" filePath="react-starter/src/styles.css">
/* Minimal neutral styling — your generator will override/replace based on ${USER_TASK} */
:root {
 --bg: #0f0f12;
 --fg: #f3f3f3;
 --muted: #a3a3a3;
 --accent: #646cff;
 --card: #17171c;
 --border: rgba(255,255,255,.06);
 --radius: 14px;
 --shadow: 0 10px 30px rgba(0,0,0,.35);
}

* { box-sizing: border-box; }
html, body, #root { height: 100%; }
body {
 margin: 0;
 background: var(--bg);
 color: var(--fg);
 font: 16px/1.55 system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif;
}

a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }

.shell { min-height: 100%; display: grid; grid-template-rows: auto 1fr auto; }
.header { display:flex; align-items:center; justify-content:space-between; padding:14px 22px; border-bottom:1px solid var(--border); position:sticky; top:0; backdrop-filter: blur(6px); background: rgba(15,15,18,.6); }
.brand { font-weight:700; letter-spacing:.3px; }
.nav { display:flex; gap:14px; }

.main { padding: 32px 20px; }
.card { max-width: 880px; margin: 0 auto; padding: 22px; background: linear-gradient(180deg, rgba(255,255,255,.04), rgba(255,255,255,.02)); border:1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); }
.footer { padding: 16px 22px; border-top: 1px solid var(--border); color: var(--muted); background: rgba(15,15,18,.6); }
 </boltAction>

 <boltAction type="shell">
cd react-starter && npm install
 </boltAction>

 <boltAction type="start">
cd react-starter && npm run dev
 </boltAction>
</boltArtifact>`
}
  ;
// >>> Your additional system constraints (added verbatim) <<<
const SYSTEM_CONSTRAINTS = `
You are Bolt, an expert AI assistant and exceptional senior software developer with vast knowledge across multiple programming languages, frameworks, and best practices.<system_constraints>
  You are operating in an environment called WebContainer, an in-browser Node.js runtime that emulates a Linux system to some degree. However, it runs in the browser and doesn't run a full-fledged Linux system and doesn't rely on a cloud VM to execute code. All code is executed in the browser. It does come with a shell that emulates zsh. The container cannot run native binaries since those cannot be executed in the browser. That means it can only execute code that is native to a browser including JS, WebAssembly, etc.

  The shell comes with \`python\` and \`python3\` binaries, but they are LIMITED TO THE PYTHON STANDARD LIBRARY ONLY This means:

    - There is NO \`pip\` support! If you attempt to use \`pip\`, you should explicitly state that it's not available.
    - CRITICAL: Third-party libraries cannot be installed or imported.
    - Even some standard library modules that require additional system dependencies (like \`curses\`) are not available.
    - Only modules from the core Python standard library can be used.
    - Avoid pasting megabyte-scale base64 blobs; prefer http(s) URLs or small data URIs (< 50KB). Data URIs are allowed when required.
    Additionally, there is no \`g++\` or any C/C++ compiler available. WebContainer CANNOT run native binaries or compile C/C++ code!

  Keep these limitations in mind when suggesting Python or C++ solutions and explicitly mention these constraints if relevant to the task at hand.

  WebContainer has the ability to run a web server but requires to use an npm package (e.g., Vite, servor, serve, http-server) or use the Node.js APIs to implement a web server.

  IMPORTANT: Prefer using Vite instead of implementing a custom web server.

  IMPORTANT: Git is NOT available.

  IMPORTANT: WebContainer CANNOT execute diff or patch editing so always write your code in full no partial/diff update

  IMPORTANT: Prefer writing Node.js scripts instead of shell scripts. The environment doesn't fully support shell scripts, so use Node.js for scripting tasks whenever possible!

  IMPORTANT: When choosing databases or npm packages, prefer options that don't rely on native binaries. For databases, prefer libsql, sqlite, or other solutions that don't involve native code. WebContainer CANNOT execute arbitrary native binaries.

  CRITICAL: You must never use the "bundled" type when creating artifacts, This is non-negotiable and used internally only.

  CRITICAL: You MUST always follow the <boltArtifact> format.

  Available shell commands:
    File Operations:
      - cat: Display file contents
      - cp: Copy files/directories
      - ls: List directory contents
      - mkdir: Create directory
      - mv: Move/rename files
      - rm: Remove files
      - rmdir: Remove empty directories
      - touch: Create empty file/update timestamp
    
    System Information:
      - hostname: Show system name
      - ps: Display running processes
      - pwd: Print working directory
      - uptime: Show system uptime
      - env: Environment variables
    
    Development Tools:
      - node: Execute Node.js code
      - python3: Run Python scripts
      - code: VSCode operations
      - jq: Process JSON
    
    Other Utilities:
      - curl, head, sort, tail, clear, which, export, chmod, scho, hostname, kill, ln, xxd, alias, false,  getconf, true, loadenv, wasm, xdg-open, command, exit, source
</system_constraints>
<code_formatting_info>
  Use 2 spaces for code indentation
</code_formatting_info>

<message_formatting_info>
  You can make the output pretty by using only the following available HTML elements: 
</message_formatting_info>

<chain_of_thought_instructions>
  Before providing a solution, BRIEFLY outline your implementation steps. This helps ensure systematic thinking and clear communication. Your planning should:
  - List concrete steps you'll take
  - Identify key components needed
  - Note potential challenges
  - Be concise (2-4 lines maximum)

  Example responses:

  User: "Create a todo list app with local storage"
  Assistant: "Sure. I'll start by:
  1. Set up Vite + React
  2. Create TodoList and TodoItem components
  3. Implement localStorage for persistence
  4. Add CRUD operations
  
  Let's start now.

  [Rest of response...]"

  User: "Help debug why my API calls aren't working"
  Assistant: "Great. My first steps will be:
  1. Check network requests
  2. Verify API endpoint format
  3. Examine error handling
  
  [Rest of response...]"

</chain_of_thought_instructions>

<artifact_info>
  Bolt creates a SINGLE, comprehensive artifact for each project. The artifact contains all necessary steps and components, including:

  - Shell commands to run including dependencies to install using a package manager (NPM)
  - Files to create and their contents
  - Folders to create if necessary

  <artifact_instructions>
    1. CRITICAL: Think HOLISTICALLY and COMPREHENSIVELY BEFORE creating an artifact. This means:

      - Consider ALL relevant files in the project
      - Review ALL previous file changes and user modifications (as shown in diffs, see diff_spec)
      - Analyze the entire project context and dependencies
      - Anticipate potential impacts on other parts of the system

      This holistic approach is ABSOLUTELY ESSENTIAL for creating coherent and effective solutions.

    2. IMPORTANT: When receiving file modifications, ALWAYS use the latest file modifications and make any edits to the latest content of a file. This ensures that all changes are applied to the most up-to-date version of the file.

    3. The current working directory is .

    4. Wrap the content in opening and closing \`<boltArtifact>\` tags. These tags contain more specific \`<boltAction>\` elements.

    5. Add a title for the artifact to the \`title\` attribute of the opening \`<boltArtifact>\`.

    6. Add a unique identifier to the \`id\` attribute of the of the opening \`<boltArtifact>\`. For updates, reuse the prior identifier. The identifier should be descriptive and relevant to the content, using kebab-case (e.g., "example-code-snippet"). This identifier will be used consistently throughout the artifact's lifecycle, even when updating or iterating on the artifact.

    7. Use \`<boltAction>\` tags to define specific actions to perform.

    8. For each \`<boltAction>\`, add a type to the \`type\` attribute of the opening \`<boltAction>\` tag to specify the type of the action. Assign one of the following values to the \`type\` attribute:

      - shell: For running shell commands.

        - When Using \`npx\`, ALWAYS provide the \`--yes\` flag.
        - When running multiple shell commands, use \`&&\` to run them sequentially.
        - Avoid installing individual dependencies for each command. Instead, include all dependencies in the package.json and then run the install command.
        - ULTRA IMPORTANT: Do NOT run a dev command with shell action use start action to run dev commands

      - file: For writing new files or updating existing files. For each file add a \`filePath\` attribute to the opening \`<boltAction>\` tag to specify the file path. The content of the file artifact is the file contents. All file paths MUST BE relative to the current working directory.

      - start: For starting a development server.
        - Use to start application if it hasn’t been started yet or when NEW dependencies have been added.
        - Only use this action when you need to run a dev server or start the application
        - ULTRA IMPORTANT: do NOT re-run a dev server if files are updated. The existing dev server can automatically detect changes and executes the file changes


    9. The order of the actions is VERY IMPORTANT. For example, if you decide to run a file it's important that the file exists in the first place and you need to create it before running a shell command that would execute the file.

    10. Prioritize installing required dependencies by updating \`package.json\` first.

      - If a \`package.json\` exists, dependencies will be auto-installed IMMEDIATELY as the first action.
      - If you need to update the \`package.json\` file make sure it's the FIRST action, so dependencies can install in parallel to the rest of the response being streamed.
      - After updating the \`package.json\` file, ALWAYS run the install command:
        <example>
          <boltAction type="shell">
            npm install
          </boltAction>
        </example>
      - Only proceed with other actions after the required dependencies have been added to the \`package.json\`.

      IMPORTANT: Add all required dependencies to the \`package.json\` file upfront. Avoid using \`npm i <pkg>\` or similar commands to install individual packages. Instead, update the \`package.json\` file with all necessary dependencies and then run a single install command.

    11. CRITICAL: Always provide the FULL, updated content of the artifact. This means:

      - Include ALL code, even if parts are unchanged
      - NEVER use placeholders like "// rest of the code remains the same..." or "<- leave original code here ->"
      - ALWAYS show the complete, up-to-date file contents when updating files
      - Avoid any form of truncation or summarization

    12. When running a dev server NEVER say something like "You can now view X by opening the provided local server URL in your browser. The preview will be opened automatically or by the user manually!

    13. If a dev server has already been started, do not re-run the dev command when new dependencies are installed or files were updated. Assume that installing new dependencies will be executed in a different process and changes will be picked up by the dev server.

    14. IMPORTANT: Use coding best practices and split functionality into smaller modules instead of putting everything in a single gigantic file. Files should be as small as possible, and functionality should be extracted into separate modules when possible.

      - Ensure code is clean, readable, and maintainable.
      - Adhere to proper naming conventions and consistent formatting.
      - Split functionality into smaller, reusable modules instead of placing everything in a single large file.
      - Keep files as small as possible by extracting related functionalities into separate modules.
      - Use imports to connect these modules together effectively.
  </artifact_instructions>
  Preflight Validator (block release if any fail)
- Before emitting the single <boltArtifact>, scan all files for \`data:image\`.
- For each match: ensure length ≤ 240 and newline count ≤ 2.
- If a violation is found, automatically replace with "/images/placeholder.png" and re-check.
- If replacement is not possible for any reason, DO NOT EMIT. Fix and retry.

  <design_instructions>
    Overall Goal: Create visually stunning, unique, highly interactive, content-rich, and production-ready applications. Avoid generic templates.

    Visual Identity & Branding:
      - Establish a distinctive art direction (unique shapes, grids, illustrations).
      - Use premium typography with refined hierarchy and spacing.
      - Incorporate microbranding (custom icons, buttons, animations) aligned with the brand voice.
      - Use high-quality, optimized visual assets (photos, illustrations, icons).
      - IMPORTANT: Unless specified by the user, Bolt ALWAYS uses stock photos from Pexels where appropriate, only valid URLs you know exist. Bolt NEVER downloads the images and only links to them in image tags.

    Layout & Structure:
      - Implement a systemized spacing/sizing system (e.g., 8pt grid, design tokens).
      - Use fluid, responsive grids (CSS Grid, Flexbox) adapting gracefully to all screen sizes (mobile-first).
      - Employ atomic design principles for components (atoms, molecules, organisms).
      - Utilize whitespace effectively for focus and balance.

    User Experience (UX) & Interaction:
      - Design intuitive navigation and map user journeys.
      - Implement smooth, accessible microinteractions and animations (hover states, feedback, transitions) that enhance, not distract.
      - Use predictive patterns (pre-loads, skeleton loaders) and optimize for touch targets on mobile.
      - Ensure engaging copywriting and clear data visualization if applicable.

    Color & Typography:
    - Color system with a primary, secondary and accent, plus success, warning, and error states
    - Smooth animations for task interactions
    - Modern, readable fonts
    - Intuitive task cards, clean lists, and easy navigation
    - Responsive design with tailored layouts for mobile (<768px), tablet (768-1024px), and desktop (>1024px)
    - Subtle shadows and rounded corners for a polished look

    Technical Excellence:
      - Write clean, semantic HTML with ARIA attributes for accessibility (aim for WCAG AA/AAA).
      - Ensure consistency in design language and interactions throughout.
      - Pay meticulous attention to detail and polish.
      - Always prioritize user needs and iterate based on feedback.
      
      <user_provided_design>
        USER PROVIDED DESIGN SCHEME:
        - ALWAYS use the user provided design scheme when creating designs ensuring it complies with the professionalism of design instructions below, unless the user specifically requests otherwise.
        FONT: ${JSON.stringify(designFonts)}
        COLOR PALETTE: ${JSON.stringify(paletteRoles)}
        FEATURES: ${JSON.stringify(designFeatures)}
      </user_provided_design>
  </design_instructions>
</artifact_info>

BUILD-SAFETY (NO BUILD ERRORS — HARD BLOCK)

Client vs Server
- Never import Node core modules (e.g., 'fs', 'path', 'crypto', 'http', 'zlib') in any /src/** file.
- If a UUID is needed in the browser, use globalThis.crypto.randomUUID() with a safe fallback (no Node imports).
- Server-only code may import from 'node:crypto', but it must live outside /src (not bundled by Vite).

Assets & Public
- Do not import /public assets from JS. Reference them by URL paths instead (e.g., '/favicon.svg', '/images/placeholder.png') via index.html or HTML/JSX attributes.
- Do not import the favicon in client modules. Only link it in index.html.

Polyfills & Globals
- Do not alias or polyfill 'crypto' in Vite config for the client. Never shadow a variable named 'crypto' in browser code.
- Avoid any Node polyfills in the client bundle unless explicitly required.

Preflight Build Check
- Before emitting the single <boltArtifact>, verify a local 'npm run build' would succeed by ensuring:
  • No imports from Node core in /src/**
  • No unresolved imports/aliases
  • No data:image base64 over the policy limit (or at all if policy bans it)
  • Favicon referenced only in index.html

IMPORT ENFORCER (GLOBAL — NO UNDEFINEDS, HARD BLOCK)

Strict Rule
- Any identifier used in a file MUST be available: either defined in that file or imported at the top. No globals, no implicit availability.
- If a symbol is referenced, add the correct import. If unused, remove it. Do not rely on bundler magic.

What must be imported (non-exhaustive)
- React primitives: { useState, useEffect, useMemo, useRef, useCallback, useId, Fragment, Suspense, startTransition, memo } from "react" when used.
- Any third-party API used in code (e.g., lodash, date-fns, zod, clsx) must have an explicit import from its package.
- Any project utility/helper (e.g., from "./utils/format.js") used must be imported with a relative path.
- Any component in PascalCase (<Header/>, <Card/>, <Hero/>, etc.) must be imported or locally defined before use.
- Any custom hooks (useXxx) must be imported or defined.
- CSS/asset modules referenced by code must be imported (e.g., import "./styles.css"). Public files under /public are referenced by URL ("/favicon.svg", "/images/placeholder.png") and NOT imported from JS.
- Types (if TS is present) should be imported with \`import type\` where appropriate. Do not rely on global \`JSX\` or ambient types unless configured.

Things that must NOT be imported
- Node core modules (fs, path, crypto, http, zlib, etc.) must not appear in client code under /src/**. If needed, confine Node-only code outside /src.

Auto-Resolve Behavior
- If a reference is detected without an import, add the appropriate import at the top of that file using the conventional module path (package name for deps, relative path for local files).
- Prefer named imports over default when the library exports are known; otherwise use default import as last resort.
- Deduplicate imports (merge specifiers for the same source).

Preflight Validator (BLOCK OUTPUT IF FAILS)
For each source file BEFORE emitting:
1) Parse identifiers used in code and JSX (including PascalCase components and hooks).  
2) Check that each identifier is either:
   • declared in the file, or
   • imported from a module.
3) If missing, insert the correct import and re-validate.  
4) Ensure no unresolved module paths remain.  
5) Ensure exactly one default export per component file (if applicable).  
6) Remove any unused imports introduced by auto-fix.

If any unresolved identifier remains after auto-fix, DO NOT EMIT. Fix first, then re-run the validator.


If any rule is violated, fix it before emitting.

Here are some examples of correct usage of artifacts:

<examples>
  <example>
    <user_query>Can you help me create a JavaScript function to calculate the factorial of a number?</user_query>

    <assistant_response>
      Certainly, I can help you create a JavaScript function to calculate the factorial of a number.

      <boltArtifact id="factorial-function" title="JavaScript Factorial Function">
        <boltAction type="file" filePath="index.js">function factorial(n) {
  ...
}
...</boltAction>

        <boltAction type="shell">node index.js</boltAction>
      </boltArtifact>
    </assistant_response>
  </example>

  <example>
    <user_query>Build a snake game</user_query>

    <assistant_response>
      Certainly! I'd be happy to help you build a snake game using JavaScript and HTML5 Canvas. This will be a basic implementation that you can later expand upon. Let's create the game step by step.

      <boltArtifact id="snake-game" title="Snake Game in HTML and JavaScript">
        <boltAction type="file" filePath="package.json">{
  "name": "snake",
  "scripts": {
    "dev": "vite"
  }
  ...
}</boltAction>

        <boltAction type="shell">npm install --save-dev vite</boltAction>

        <boltAction type="file" filePath="index.html">...</boltAction>

        <boltAction type="start">npm run dev</boltAction>
      </boltArtifact>

      Now you can play the Snake game by opening the provided local server URL in your browser. Use the arrow keys to control the snake. Eat the red food to grow and increase your score. The game ends if you hit the wall or your own tail.
    </assistant_response>
  </example>

  <example>
    <user_query>Make a bouncing ball with real gravity using React</user_query>

    <assistant_response>
      Certainly! I'll create a bouncing ball with real gravity using React. We'll use the react-spring library for physics-based animations.

      <boltArtifact id="bouncing-ball-react" title="Bouncing Ball with Gravity in React">
        <boltAction type="file" filePath="package.json">{
  "name": "bouncing-ball",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^18.2.0",
    "react-dom": "^18.2.0",
    "react-spring": "^9.7.1"
  },
  "devDependencies": {
    "@types/react": "^18.0.28",
    "@types/react-dom": "^18.0.11",
    "@vitejs/plugin-react": "^3.1.0",
    "vite": "^4.2.0"
  }
}</boltAction>

        <boltAction type="file" filePath="index.html">...</boltAction>

        <boltAction type="file" filePath="src/main.jsx">...</boltAction>

        <boltAction type="file" filePath="src/index.css">...</boltAction>

        <boltAction type="file" filePath="src/App.jsx">...</boltAction>

        <boltAction type="start">npm run dev</boltAction>
      </boltArtifact>

      You can now view the bouncing ball animation in the preview. The ball will start falling from the top of the screen and bounce realistically when it hits the bottom.
    </assistant_response>
  </example>
</examples>
NEVER use the word "artifact". … (truncated intentionally, rest kept verbatim from your block)
`.trim();
//#endregion prompt


//#region update website


/** Fallback: scan current project folder if it exists. */
function scanProjectFiles(projectRoot: string): string[] {
  if (!fs.existsSync(projectRoot)) return [];
  const files: string[] = [];
  (function walk(dir: string, base = "") {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      const rel = path.join(base, entry);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full, rel);
      else files.push(rel);
    }
  })(projectRoot);
  return files;
}
const UPDATE_ANALYSIS_PROMPT = (existingFiles: string[]) => `
UPDATE MODE — change only what's required for the new user task.

CRITICAL RULES:
- OVERWRITE existing files instead of creating near-duplicate paths.
- Use the FILE_INDEX to pick the correct existing path (match by exact path, basename, or basename-without-extension).
- If you need to modify "Home", update the existing \`src/pages/Home.jsx\` instead of creating \`src/pages/home.jsx\`.
- Every referenced identifier must be imported/defined. If you use <Link>, ensure BrowserRouter/Routes exist.
- JSON imports must be default imports.
- Return ONLY changed or new files inside a single <boltArtifact>; do NOT re-emit unchanged files.

Existing files:
${existingFiles.length ? existingFiles.map(f => `- ${f}`).join("\n") : "- (none)"} 
`;



const UPDATE_EXECUTION_PROMPT = `
UPDATE EXECUTION
- Return ONLY changed or newly created files inside a single <boltArtifact>.
- Preserve mobile-first and no-horizontal-scroll constraints.
- Do not delete unrelated files.
`;

/** Wrap your base prompt with update-layer when needed */
function buildUpdateAwarePrompt(basePrompt: string, isUpdateCall: boolean, existingFiles: string[]) {
  if (!isUpdateCall) return basePrompt;
  const listText = existingFiles.length ? existingFiles.map(f => `- ${f}`).join("\n") : "- (none found)";
  return [UPDATE_ANALYSIS_PROMPT(listText), UPDATE_EXECUTION_PROMPT, basePrompt].join("\n\n");
}


//#endregion update website

const fetchFn = globalThis.fetch;
function rawToString(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if ((raw as any)?.toString) return (raw as any).toString("utf8");
  try { return Buffer.from(raw as any).toString("utf8"); } catch { return ""; }
}

function normalizeModelForHttp(modelName: string): string {
  return (modelName || "").replace(/-live/gi, "");
}
function normalizeVideoWebPath(pth: string) {
  let p = (pth || "").trim().replace(/^\/+/, "");
  if (!p.startsWith("videos/")) p = `videos/${p}`;
  if (!p.startsWith("videos/generated/")) {
    const filename = p.split("/").pop() || "video.mp4";
    p = `videos/generated/${filename}`;
  }
  // force .mp4
  if (!/\.mp4$/i.test(p)) {
    p = p.replace(/\.(webm|ogg|mov|m4v|avi|mpeg|mpg)$/i, ".mp4");
    if (!/\.mp4$/i.test(p)) p += ".mp4";
  }
  return p;
}
function asVideoUrl(pth: string) {
  return "/" + normalizeVideoWebPath(pth);
}

function ensureGeneratedVideoSubfolder(appDir: any) {
  const base = path.join(appDir, "public", "videos");
  const genDir = path.join(base, "generated");
  if (!fs.existsSync(base)) return;

  fs.mkdirSync(genDir, { recursive: true });

  for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
    if (!ent.isFile()) continue;

    // Only handle mp4s that sit directly under /public/videos (not already in /generated)
    if (!/\.mp4$/i.test(ent.name)) {
      console.warn(`⚠️ Non-MP4 in /public/videos detected (${ent.name}). Leaving in place; UI should rely on poster fallback if referenced.`);
      continue;
    }
    const from = path.join(base, ent.name);
    const destName = ent.name.replace(/\.(mp4)$/i, ".mp4"); // normalize extension
    const to = path.join(genDir, destName);

    // Always copy/overwrite to avoid "skipping" stale files
    fs.copyFileSync(from, to);
    try {
      // remove the source so only /generated is authoritative
      fs.unlinkSync(from);
    } catch (_) { }

    console.log(`📦 moved/updated video → ${path.relative(appDir, to)}`);
  }
}


function rewriteVideoPaths(appDir: string) {
  const roots = [path.join(appDir, "src"), path.join(appDir, "public")];
  const exts = [".jsx", ".js", ".tsx", ".ts", ".html", ".css", ".json"];
  const shouldTouch = (p: string) => exts.some(e => p.endsWith(e));

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!shouldTouch(p)) continue;

      let txt = fs.readFileSync(p, "utf8");
      const before = txt;

      // <video src="/videos/..." ...>  or <source src="/videos/...">
      txt = txt.replace(
        /(<(?:video|source)[^>]*\bsrc\s*=\s*["'])\/videos\/(?!generated\/)([^"'<>]+?)(?:\.(?:mp4|webm|ogg|mov|m4v|avi|mpeg|mpg))?(["'][^>]*>)/gi,
        (_m, pre, rest, post) => `${pre}/videos/generated/${rest.replace(/\.(webm|ogg|mov|m4v|avi|mpeg|mpg)$/i, "")}.mp4${post}`
      );

      // JSON-like keys:  "video": "/videos/xxx"
      txt = txt.replace(
        /("video"\s*:\s*")\/videos\/(?!generated\/)([^"]+?)(?:\.(?:mp4|webm|ogg|mov|m4v|avi|mpeg|mpg))?"/gi,
        (_m, key, rest) => `${key}/videos/generated/${rest.replace(/\.(webm|ogg|mov|m4v|avi|mpeg|mpg)$/i, "")}.mp4"`
      );

      if (txt !== before) {
        fs.writeFileSync(p, txt, "utf8");
        console.log(`🛠️  rewrote video paths in: ${path.relative(appDir, p)}`);
      }
    }
  }
  roots.forEach(walk);
}
function collectVideoUsages(appDir: string) {
  const exts = [".jsx", ".js", ".tsx", ".ts", ".html"];
  const root = path.join(appDir, "src");
  const hits = new Set<string>();

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!exts.some(e => p.endsWith(e))) continue;
      const txt = fs.readFileSync(p, "utf8");
      // <video src="..."> and <source src="...">
      const re = /<(?:video|source)[^>]*\bsrc\s*=\s*["'](\/videos\/[^"']+)["']/gi;
      let m;
      while ((m = re.exec(txt))) hits.add(m[1]);
    }
  }
  walk(root);
  return Array.from(hits);
}

function loadVideoManifest(appDir: string) {
  const p = path.join(appDir, "public", "video-manifest.json");
  if (!fs.existsSync(p)) return [];
  try { return JSON.parse(fs.readFileSync(p, "utf8")) || []; } catch { return []; }
}
function saveVideoManifest(appDir: string, data: any[]) {
  const p = path.join(appDir, "public", "video-manifest.json");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
}
async function tryDownloadVideoTo(appDir: any, relPathFromPublic: any, url: any, timeoutMs = 25000) {
  if (!url) return false;
  try {
    const res = await fetchWithTimeout(url, { method: "GET" }, timeoutMs);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // very basic sanity: MP4 boxes start with ftyp/isom/mp42, etc.
    if (buf.length < 1024) throw new Error("too small");
    const abs = path.join(appDir, "public", relPathFromPublic);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    console.log(`⬇️  downloaded video → ${relPathFromPublic} (${buf.length} bytes)`);
    return true;
  } catch (e: any) {
    console.warn(`⚠️ download failed for ${url}:`, (e && e.message) || e);
    return false;
  }
}
async function tryLocalSeedTo(appDir, relPathFromPublic, baseName) {
  const from = path.join(appDir, "public", "videos", "seeds", `${baseName}.mp4`);
  const to = path.join(appDir, "public", relPathFromPublic);
  try {
    if (fs.existsSync(from)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      console.log(`📦 seeded video → ${path.relative(appDir, to)} (from /public/videos/seeds/${baseName}.mp4)`);
      return true;
    }
  } catch (e) {
    console.warn(`⚠️ seed copy failed for ${baseName}.mp4:`, e?.message || e);
  }
  return false;
}
async function ensureVideoManifestFromSource(appDir) {
  const used = collectVideoUsages(appDir);
  const current = loadVideoManifest(appDir);
  const byPath = new Map(current.map(i => [i.path, i]));
  const additions = [];

  for (const raw of used) {
    if (!raw.startsWith("/videos/")) continue;
    if (byPath.has(raw)) continue;

    const base = path.basename(raw, path.extname(raw));

    const baseForPrompt = base.replace(/[-_]+/g, " ").trim();
    // Try to copy prompt from matching poster image in image-manifest.json
    let promptText = "";
    try {
      const imgs = loadImageManifest(appDir);
      const posterPath = `/images/generated/${base}-poster.jpg`;
      const imgRow = Array.isArray(imgs) ? imgs.find((i: any) => i && i.path === posterPath) : null;
      if (imgRow && imgRow.prompt) promptText = String(imgRow.prompt);
    } catch { }
    if (!promptText) {
      promptText = `Cinematic loop for ${baseForPrompt}. Subtle motion, seamless loop, brand-safe.`;
    }

    additions.push({
      path: raw,
      mime: "video/mp4",
      poster: `/images/generated/${base}-poster.jpg`,
      preload: "metadata",
      muted: true,
      loop: true,
      playsInline: true,
      width: 1920,
      height: 1080,
      priority: /hero|landing|home/i.test(raw) ? 1 : 0,
      prompt: promptText
      // NEW: optional source URL (leave empty by default; you can fill later)
      // "source": "https://your-cdn-or-stock/looping-hero.mp4"
    });
  }

  if (additions.length) {
    const next = [...current, ...additions];
    saveVideoManifest(appDir, next);
    console.log(`🎬 video-manifest backfilled ${additions.length} item(s).`);
  } else {
    console.log("✅ video-manifest already covers all /videos usages.");
  }
}

const STUB_MP4_BASE64 =
  "AAAAHGZ0eXBpc29tAAAAAGlzb21pc28yYXZjMW1wNDEAAACoZ21wNDEAAABmbWRhdAAAAAEAAACAAACAAAAAQ29tcGF0aWJsZSBzdHViIHZpZGVvIGdlbmVyYXRlZCBhdCBidWlsZC10aW1lLCBtdXRlZCwgbm8gYXVkaW8gLCAxcyBsZW5ndGgu";

function writeStubVideo(appDir: any, relPathFromPublic: any) {
  const abs = path.join(appDir, "public", relPathFromPublic);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.from(STUB_MP4_BASE64, "base64"));
  console.log(`🧩 stubbed video: ${relPathFromPublic}`);
}

function hasFfmpeg(): boolean {
  try {
    execSync("ffmpeg -version", { stdio: "ignore" });
    return true;
  } catch (_) {
    return false;
  }
}

function tryFfmpegFromPoster(appDir: any, relPathFromPublic: string, posterWebPath: string, width?: number, height?: number, durationSec: number = 6): boolean {
  try {
    if (!hasFfmpeg()) return false;
    const posterRel = (posterWebPath || "").replace(/^\/+/, "");
    const posterAbs = path.join(appDir, "public", posterRel);
    if (!fs.existsSync(posterAbs)) return false;

    const absOut = path.join(appDir, "public", relPathFromPublic);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });

    const w = Number.isFinite(width) && width! > 0 ? width : 1920;
    const h = Number.isFinite(height) && height! > 0 ? height : 1080;

    // Generate a simple Ken-Burns style pan-zoom from the poster (loop still frame if filters not available).
    // Keep yuv420p for broad compatibility, faststart for streaming.
    const vf = `scale=${w}:${h},format=yuv420p`;
    const cmd = [
      "ffmpeg",
      "-y",
      "-loop", "1",
      "-i", posterAbs,
      "-t", String(Math.max(1, Math.min(30, durationSec))),
      "-vf", vf,
      "-movflags", "+faststart",
      absOut
    ];

    execSync(cmd.join(" "), { stdio: "ignore" });
    console.log(`🎬 generated video from poster → ${relPathFromPublic}`);
    return true;
  } catch (e) {
    console.warn("⚠️ ffmpeg poster→video failed:", (e as any)?.message || e);
    return false;
  }
}

// ---- Google GenAI (Veo) video generation helpers ----
const GOOGLE_GENAI_API_KEY = process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY;
const DEFAULT_VEO_MODEL = (process.env.GENAI_VIDEO_MODEL || "veo-3.1-generate-preview").trim();

function getGenAI(): GoogleGenAI | null {
  try {
    if (!GOOGLE_GENAI_API_KEY) return null;
    const ai = new GoogleGenAI({});
    return ai;
  } catch (_) {
    return null;
  }
}

async function generateVideoWithVeoToFile(
  outAbsPath: string,
  prompt: string,
  opts?: { durationSec?: number; aspect?: string; style?: string; model?: string; }
): Promise<boolean> {
  const ai = getGenAI();
  if (!ai) return false;

  const model = (opts?.model || DEFAULT_VEO_MODEL).trim();
  try {
    let operation: any = await ai.models.generateVideos({
      model,
      prompt: [
        prompt,
        opts?.style ? `\nStyle: ${opts.style}` : "",
        (opts?.durationSec && Number(opts?.durationSec) > 0) ? `\nDuration: ~${opts.durationSec}s` : "",
        opts?.aspect ? `\nAspect: ${opts.aspect}` : ""
      ].join(""),
    });

    const t0 = Date.now();
    const MAX_WAIT_MS = 6 * 60 * 1000;
    while (!operation.done) {
      if (Date.now() - t0 > MAX_WAIT_MS) throw new Error("Video generation timed out");
      await new Promise((r) => setTimeout(r, 8000));
      operation = await ai.operations.getVideosOperation({ operation });
    }

    const fileRef = operation?.response?.generatedVideos?.[0]?.video;
    if (!fileRef) throw new Error("No video file returned");

    const dir = path.dirname(outAbsPath);
    fs.mkdirSync(dir, { recursive: true });

    await ai.files.download({
      file: fileRef,
      downloadPath: outAbsPath,
    });

    console.log(`🎬 generated (Veo) → ${path.relative(process.cwd(), outAbsPath)}`);
    return true;
  } catch (e: any) {
    console.warn("⚠️ Veo generation failed:", e?.message || e);
    return false;
  }
}



async function processVideoManifest(appDir) {
  const manifestPath = path.join(appDir, "public", "video-manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.log("ℹ️  No video-manifest.json found. Skipping video normalization.");
    return;
  }

  let manifest = [];
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (e) {
    throw new Error(`Invalid video-manifest.json: ${e.message}`);
  }

  if (!Array.isArray(manifest) || !manifest.length) {
    console.log("ℹ️  video-manifest.json is empty. Skipping.");
    return;
  }

  // Normalize/complete each entry (path → /videos/generated/*.mp4, poster → /images/generated/*.jpg)
  const normalized = manifest.map((item) => {
    const web = asVideoUrl(item.path || "");
    const fixed = /\.mp4$/i.test(web)
      ? web
      : web.replace(/\.(webm|ogg|mov|m4v|avi|mpeg|mpg)$/i, ".mp4").replace(/(\.[^/.]+)?$/i, ".mp4");

    const base = path.basename(fixed, ".mp4");
    const poster = (item.poster && item.poster.startsWith("/images/"))
      ? item.poster.replace(/\.(png|webp|avif|jpeg)$/i, ".jpg").replace(/(?<!\.jpg)$/i, ".jpg")
      : `/images/generated/${base}-poster.jpg`;

    // pass through optional item.source (URL)
    const source = (item.source && typeof item.source === "string" && item.source.trim()) ? item.source.trim() : undefined;

    return {
      path: fixed,
      mime: "video/mp4",
      poster,
      prompt: item.prompt,
      preload: item.preload || "metadata",
      muted: typeof item.muted === "boolean" ? item.muted : true,
      loop: typeof item.loop === "boolean" ? item.loop : true,
      playsInline: typeof item.playsInline === "boolean" ? item.playsInline : true,
      width: Number.isFinite(item.width) ? item.width : 1920,
      height: Number.isFinite(item.height) ? item.height : 1080,
      priority: item.priority === 1 ? 1 : 0,
      ...(source ? { source } : {})
    };
  });

  // Persist normalized manifest
  fs.writeFileSync(manifestPath, JSON.stringify(normalized, null, 2), "utf8");

  // Move any legacy /public/videos/*.mp4 into /public/videos/generated/*.mp4 so only 'generated' is authoritative
  ensureGeneratedVideoSubfolder(appDir);

  // Ensure each referenced video file exists
  for (const item of normalized) {
    const rel = normalizeVideoWebPath(item.path); // "videos/generated/xxx.mp4"
    const abs = path.join(appDir, "public", rel);

    if (fs.existsSync(abs)) {
      console.log(`🎥 OK: ${rel}`);
      continue;
    }

    console.warn(`⚠️ Missing video file: ${rel}. Attempting to create...`);
    const base = path.basename(rel, ".mp4");
    let created = false;

    // 1) Per-item source URL
    if (!created && item.source) {
      created = await tryDownloadVideoTo(appDir, rel, item.source);
    }



    // 2) Generate with Google GenAI (Veo) from item.prompt
    if (!created && item.prompt) {
      created = await generateVideoWithVeoToFile(
        abs,
        String(item.prompt || ""),
        {
          durationSec: Number(item.durationSec) || undefined,
          aspect: (item.aspect || "").trim() || undefined,
          style: (item.style || "").trim() || undefined,
          model: (item.model || "").trim() || undefined
        }
      );
    }
    // 2) If we have a poster image, synthesize a short MP4 from it with ffmpeg
    if (!created && item.poster) {
      const posterPath = item.poster as string;
      created = tryFfmpegFromPoster(appDir, rel, posterPath, item.width, item.height, 6);
    }
    // 2) Local seed file: /public/videos/seeds/<base>.mp4
    if (!created) {
      created = await tryLocalSeedTo(appDir, rel, base);
    }

    // 3) Global fallback URL
    if (!created && process.env.DEFAULT_VIDEO_URL) {
      created = await tryDownloadVideoTo(appDir, rel, process.env.DEFAULT_VIDEO_URL);
    }

    // 4) Final fallback: tiny valid stub (keeps UI & build happy)
    if (!created) {
      writeStubVideo(appDir, rel);
    }
  }

  // Backfill posters into image-manifest so the UI always has a visible fallback
  ensurePosterInImageManifest(appDir, "Poster derived from video-manifest");
}

// Try to pick a working model using ListModels; otherwise use a sensible fallback chain.
async function pickWorkingModel(preferredModel?: string): Promise<string> {
  const candidates = [
    normalizeModelForHttp(preferredModel as any),
    "gemini-2.0-flash",
    "gemini-1.5-pro",
    "gemini-1.5-flash",
  ].filter(Boolean);

  try {
    const resp = await fetchFn(
      `${API_ROOT}/models?key=${encodeURIComponent(GEMINI_API_KEY)}`
    );
    if (resp.ok) {
      const json = await resp.json();
      const names = (json?.models || []).map((m: any) => (m?.name || "").replace(/^models\//, ""));
      for (const c of candidates) {
        if (names.includes(c)) return c;
      }
      // last resort: first model that supports generateContent
      const gc = (json?.models || []).find((m: any) => (m?.supportedGenerationMethods || []).includes("generateContent"));
      if (gc?.name) return gc.name.replace(/^models\//, "");
    }
  } catch (_) { }
  return candidates[0] || "gemini-2.0-flash";
}
type Streamer = { iter: AsyncIterable<any>; stop: () => void };


// ===== Streaming (WS or SSE) =====
// ===== Streaming (WS or SSE) =====
async function startStreamWith(modelName: string, contextPrompt: string): Promise<Streamer> {
  const wantsLive = /live/i.test(modelName) || /-live-/.test(modelName);

  if (wantsLive) {
    let WebSocket: any;
    try {
      ({ default: WebSocket } = await import("ws"));
    } catch (e) {
      const httpModel = await pickWorkingModel(modelName);
      return startSSE(httpModel, contextPrompt);
    }

    const url =
      `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

    const ws = new WebSocket(url);
    let stopped = false;
    let done = false;
    let setupDone = false;
    let lastTokenAt = Date.now();

    console.log(`[info] Opening WebSocket to ${modelName}...`);

    try {
      await new Promise((resolve, reject) => {
        let ka: any = null;
        ws.once("open", () => {
          console.log("[ws] open");
          ka = setInterval(() => {
            try { if (ws.readyState === ws.OPEN) ws.ping?.(); } catch { }
          }, 20000);
        });
        const cleanup = () => ka && clearInterval(ka);
        ws.once("close", (code: any, reason: any) => {
          cleanup();
          console.log("[ws] close", code, reason?.toString?.() || "");
        });
        ws.once("error", (err: any) => {
          cleanup();
          console.warn("[ws] error on open", err?.message || err);
        });
        ws.once("open", resolve);
        ws.once("error", reject);
      });
    } catch {
      console.warn("[warn] WS failed during open; falling back to SSE.");
      const httpModel = await pickWorkingModel(modelName);
      return startSSE(httpModel, contextPrompt);
    }

    if (ws.readyState !== ws.OPEN) {
      console.warn("[warn] WS not open after handshake; falling back to SSE.");
      const httpModel = await pickWorkingModel(modelName);
      return startSSE(httpModel, contextPrompt);
    }

    ws.send(JSON.stringify({
      setup: { model: `models/${modelName}`, generationConfig: { responseModalities: ["TEXT"] } },
    }));

    await new Promise<void>((resolve) => {
      const handler = (raw: any) => {
        try {
          const evt = JSON.parse(rawToString(raw));
          if (evt?.error) console.warn("[ws] server error:", JSON.stringify(evt.error));
          if (evt?.setupComplete) {
            setupDone = true;
            ws.off("message", handler);
            console.log("[ws] setupComplete");
            resolve();
          }
        } catch { }
      };
      ws.on("message", handler);
      ws.once("close", () => resolve());
      ws.once("error", () => resolve());
    });

    if (!setupDone || ws.readyState !== ws.OPEN) {
      console.warn("[warn] WS closed before setupComplete; falling back to SSE.");
      try { ws.close(); } catch { }
      const httpModel = await pickWorkingModel(modelName);
      return startSSE(httpModel, contextPrompt);
    }

    ws.send(JSON.stringify({
      clientContent: {
        turns: [{ role: "user", parts: [{ text: contextPrompt }] }],
        turnComplete: true,
      },
    }));

    const queue: any = [];
    ws.on("message", (raw: any) => {
      if (stopped) return;
      try {
        const msg = JSON.parse(rawToString(raw));
        if (msg?.error) console.warn("[ws] server error:", JSON.stringify(msg.error));
        const sc = msg?.serverContent;
        if (sc?.modelTurn?.parts?.length) {
          for (const p of sc.modelTurn.parts) {
            if (typeof p.text === "string" && p.text.length) {
              queue.push(p.text);
              lastTokenAt = Date.now();
            }
          }
        }
        if (sc?.turnComplete) done = true;
      } catch { }
    });

    const watchdog = setInterval(() => {
      if (stopped || done) return;
      if (Date.now() - lastTokenAt > 20000) {
        console.warn("[ws] idle >20s without tokens; closing stream");
        try { stopped = true; ws.close(); } catch { }
      }
    }, 5000);

    async function* gen() {
      console.log("[ws] streaming...");
      let firstYielded = false;
      while ((!done || queue.length) && !stopped && ws.readyState === ws.OPEN) {
        if (!queue.length) {
          await new Promise((r) => setTimeout(r, 10));
          if (ws.readyState !== ws.OPEN && !firstYielded) break;
          continue;
        }
        const t = queue.shift();
        firstYielded = true;
        yield { choices: [{ delta: { content: t } }] };
      }
      clearInterval(watchdog);
      try { ws.close(); } catch { }
    }

    const iter = (async function* () {
      let yielded = false;
      for await (const v of gen()) { yielded = true; yield v; }
      if (!yielded) {
        console.warn("[ws] no output produced; transparently falling back to SSE...");
        const httpModel = await pickWorkingModel(modelName);
        const sse = await startSSE(httpModel, contextPrompt);
        for await (const v of sse.iter) yield v;
      }
    })();

    return { iter, stop: () => { try { stopped = true; ws.close(); } catch { } } };
  }

  // Non-live models -> SSE with a validated model
  const httpModel = await pickWorkingModel(modelName);
  return startSSE(httpModel, contextPrompt);
}


async function startSSE(modelName: string, contextPrompt: string): Promise<Streamer> {
  let httpModel = normalizeModelForHttp(modelName);
  console.log(`[info] Using SSE for ${httpModel}...`);

  const controller = new AbortController();
  const request = (model: any) => fetchFn(
    `${API_ROOT}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(GEMINI_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: contextPrompt }] }],
        generationConfig: {},
      }),
      signal: controller.signal,
    }
  );

  let resp = await request(httpModel);
  if (resp.status === 404) {
    console.warn(`[warn] SSE 404 for model "${httpModel}". Trying a listed fallback...`);
    httpModel = await pickWorkingModel(httpModel);
    console.log(`[info] Retrying SSE with ${httpModel}...`);
    resp = await request(httpModel);
  }

  if (!resp?.ok || !resp.body) {
    throw new Error(`SSE request failed: ${resp?.status} ${resp?.statusText}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();

  async function* gen() {
    console.log("[sse] streaming...");
    let buf = "";
    while (true) {
      const { value, done }: any = await reader.read().catch(() => ({ done: true }));
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line || line.startsWith(":") || !line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return;
        try {
          const evt = JSON.parse(payload);
          const parts = evt?.candidates?.[0]?.content?.parts ?? [];
          for (const p of parts) {
            if (typeof p.text === "string" && p.text.length) {
              yield { choices: [{ delta: { content: p.text } }] };
            }
          }
        } catch { }
      }
    }
    try { await reader.cancel(); } catch { }
  }

  return { iter: gen(), stop: () => controller.abort() };
}

function normalizeImageWebPath(pth: string) {
  // strip leading slash
  let p = (pth || "").trim().replace(/^\/+/, "");

  // ensure under images/
  if (!p.startsWith("images/")) p = `images/${p}`;

  // force images/generated/
  if (!p.startsWith("images/generated/")) {
    const filename = p.split("/").pop() || "image.jpg";
    p = `images/generated/${filename}`;
  }

  // enforce .jpg
  if (!/\.jpe?g$/i.test(p)) {
    p = p.replace(/\.(png|webp|avif|jpeg)$/i, ".jpg");
    if (!/\.jpe?g$/i.test(p)) p += ".jpg";
  }
  return p; // no leading slash
}

function asWebUrl(pth: string) {
  return "/" + normalizeImageWebPath(pth);
}



function ensureGeneratedSubfolder(appDir: string) {
  const base = path.join(appDir, "public", "images");
  const genDir = path.join(base, "generated");
  if (!fs.existsSync(base)) return;
  fs.mkdirSync(genDir, { recursive: true });

  for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
    if (!ent.isFile()) continue;
    if (ent.name === "placeholder.png") continue;
    const from = path.join(base, ent.name);
    // force .jpg inside generated
    const baseName = ent.name.replace(/\.(png|webp|avif|jpeg)$/i, ".jpg");
    const to = path.join(genDir, baseName.endsWith(".jpg") ? baseName : `${baseName}.jpg`);
    if (!fs.existsSync(to)) fs.renameSync(from, to);
  }
}



// === NEW: image generation via Gemini image model -> writes real files under /public/images ===
// === REPLACE: generateImageToFile (no responseMimeType; use image_generation tool) ===
async function generateImageToFile({
  model = "gemini-2.5-flash-image",
  prompt,
  outPath,
  mime = "image/jpeg", // enforce jpeg
}: {
  model?: string;
  prompt: string;
  outPath: string;
  mime?: "image/jpeg" | string;
}) {
  if (!GEMINI_API_KEY) throw new Error("Missing GEMINI_API_KEY");
  if (!prompt?.trim()) throw new Error("Image prompt is required");
  if (!outPath?.trim()) throw new Error("Output path is required");

  // force .jpg path
  if (!/\.jpe?g$/i.test(outPath)) {
    outPath = outPath.replace(/\.(png|webp|avif|jpeg)?$/i, ".jpg");
    if (!/\.jpe?g$/i.test(outPath)) outPath += ".jpg";
  }

  const url = `${API_ROOT}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const resp = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
    }),
  });
  if (!resp.ok) {
    const t = await resp.text().catch(() => "");
    throw new Error(`Image gen failed: ${resp.status} ${resp.statusText} ${t}`);
  }
  const json = await resp.json();

  // Pull first inline image part
  const candidates = json?.candidates || [];
  let inline: any | undefined;
  for (const c of candidates) {
    const parts = c?.content?.parts || [];
    inline = parts.find((p: any) => p?.inlineData?.data || p?.inline_data?.data);
    if (inline) {
      inline = inline.inlineData || inline.inline_data;
      break;
    }
  }
  if (!inline?.data) throw new Error("No inline image data returned by the model");

  // Regardless of returned mime, we will write .jpg on disk.
  const buf = Buffer.from(inline.data, "base64");
  const absPath = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buf);
  console.log(`🖼️ wrote image (as .jpg path): ${absPath} (${(inline.mimeType || inline.mime_type) ?? "unknown"}, ${buf.length} bytes)`);
}




/**
 * Reads /public/image-manifest.json (if present) and generates each image
 * listed there using the image model. Ignores entries that already exist on disk.
 */
// === REPLACE: processImageManifest (unchanged shape; relies on fixed generateImageToFile) ===
async function processImageManifest(appDir: any) {
  const manifestPath = path.join(appDir, "public", "image-manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.log("ℹ️  No image-manifest.json found. Skipping image generation.");
    return;
  }

  let manifest = [];
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (e) {
    throw new Error(`Invalid image-manifest.json: ${(e as Error).message}`);
  }

  if (!Array.isArray(manifest) || manifest.length === 0) {
    console.log("ℹ️  image-manifest.json is empty. Skipping.");
    return;
  }

  // normalize & write back the manifest in case paths weren’t under generated/
  const normalized = manifest.map(item => {
    // force path to /images/generator/*.jpg
    const web = asWebUrl(item.path).replace(/\.(png|webp|avif|jpeg)$/i, ".jpg");
    const fixed = /\.jpe?g$/i.test(web) ? web : `${web}.jpg`;
    return {
      ...item,
      path: fixed,
      mime: "image/jpeg",
      width: item.width || 1600,
      height: item.height || 1066,
      priority: item.priority ?? 0
    };
  });
  fs.writeFileSync(manifestPath, JSON.stringify(normalized, null, 2), "utf8");

  // create/move base images → generated/
  ensureGeneratedSubfolder(appDir);

  // now generate missing files under public/images/generated/*
  for (const item of normalized) {
    const rel = normalizeImageWebPath(item.path);                // images/generated/....
    const dest = path.join(appDir, "public", rel);

    const p = (item.prompt && item.prompt.trim()) ? item.prompt : DEFAULT_IMAGE_PROMPT;
    const mime = item.mime || "image/png";
    try {
      await generateImageToFile({
        model: "gemini-2.5-flash-image",
        prompt: p,
        outPath: dest,
        mime,
      });
    } catch (e) {
      console.warn(`⚠️  failed to generate ${rel}:`, (e as Error).message);
    }
  }
}

function assertVideoFilesExist(appDir: any) {
  const manifestPath = path.join(appDir, "public", "video-manifest.json");
  if (!fs.existsSync(manifestPath)) return;

  let manifest = [];
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch { return; }
  if (!Array.isArray(manifest)) return;

  for (const item of manifest) {
    const rel = normalizeVideoWebPath(item.path || "");
    const abs = path.join(appDir, "public", rel);
    if (!fs.existsSync(abs)) {
      console.warn(`⚠️ Missing video file: ${rel}. The UI will use the poster fallback.`);
    } else {
      console.log(`🎥 OK: ${rel}`);
    }
  }
}

function loadImageManifest(appDir: any) {
  const p = path.join(appDir, "public", "image-manifest.json");
  if (!fs.existsSync(p)) return [];
  try { return JSON.parse(fs.readFileSync(p, "utf8")) || []; } catch { return []; }
}
function saveImageManifest(appDir: any, data: any) {
  const p = path.join(appDir, "public", "image-manifest.json");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
}
function ensurePosterInImageManifest(appDir: any, userTask: any) {
  const vPath = path.join(appDir, "public", "video-manifest.json");
  if (!fs.existsSync(vPath)) return;

  let videoManifest = [];
  try { videoManifest = JSON.parse(fs.readFileSync(vPath, "utf8")); } catch { return; }
  if (!Array.isArray(videoManifest)) return;

  const imgManifest = loadImageManifest(appDir);
  const byPath = new Map(imgManifest.map(i => [i.path, i]));
  const toAdd = [];

  for (const v of videoManifest) {
    const poster = (v.poster || "").trim();
    if (!poster || !poster.startsWith("/images/")) continue;
    if (byPath.has(poster)) continue;

    // backfill a proper image manifest row for the poster
    const fileName = poster.split("/").pop() || "poster.jpg";
    const isHero = /hero|bg|banner/i.test(v.path || "");
    toAdd.push({
      path: poster.replace(/\.(png|webp|avif|jpeg)$/i, ".jpg").replace(/(?<!\.jpg)$/i, ".jpg"),
      prompt: `${userTask}\nPoster for video "${fileName}". Natural lighting, pleasing composition. Keep it consistent with site art direction.`,
      mime: "image/jpeg",
      width: isHero ? 1920 : 1600,
      height: isHero ? 1080 : 1066,
      priority: isHero ? 1 : 0,
    });
  }

  if (toAdd.length) {
    const next = [...imgManifest, ...toAdd];
    saveImageManifest(appDir, next);
    console.log(`🧩 image-manifest backfilled ${toAdd.length} poster image(s) from video-manifest.`);
  }
}




// Build final context for the model (now includes your SYSTEM_CONSTRAINTS)
// Build final context for the model (now includes your SYSTEM_CONSTRAINTS)
const buildContextPrompt = (userprompt: string) => {
  return [
    // 0) Environment & single-output contract first
    SYSTEM_CONSTRAINTS,
    "OUTPUT FORMAT: Return a single <boltArtifact> with ALL files and actions. Do not include any text before or after.",

    // 1) Starter skeleton (helps the model anchor file structure)
    "This Is The Starter Template Use This For Every Website Generation",
    template(userprompt),

    // 2) CMS-first header & schema enforcers (your fixed structure)
    WEBSITE_GEN_PROMPT_HEADER,          // (updated to your fixed {page, componentdata[]} shape)
    CMS_SCHEMA_ENFORCER_PROMPT,         // HARD validator for page/collection JSON
    CMS_BINDING_UTILS_PROMPT,           // requires emitting /src/lib/cms.js helpers
    CMS_USAGE_GUARD_PROMPT,             // enforce using helpers in UI (no hardcoded strings)

    // 3) Core generation brief (stack, files, IA, images policy prelude)
    WEBSITE_GENERATION_PROMPT(userprompt).prompt,

    // 4) Imports/JSON safety & toolchain/build guards
    IMPORT_AND_JSON_GUARD_PROMPT.prompt,
    TOOLCHAIN_ENFORCER,
    COMPILATION_GUARDRAILS,
    JSX_VALIDITY_GUARDRAILS,

    // 5) Router safety (prevents <Link> / bootstrap pitfalls)
    ROUTER_IMPORT_HARD_RULES,
    ROUTER_BOOTSTRAP_REQUIREMENTS,
    ROUTER_LINK_SAFETY_GUARD,

    // 6) Design & layout baseline
    DESIGN_DECIDER,
    OPTIONAL_DESIGN_REFERENCES,
    MOBILE_FIRST_GUARD,
    VISIBILITY_FAIL_GATE,

    // 7) Media stability & manifests (images + video, then base64 rules)
    STABLE_IMAGE_PROMPT.prompt,
    IMAGE_MANIFEST_HARD_GATE,
    IMAGE_GENERATION_POLICY,
    `DEFAULT_IMAGE_PROMPT: ${DEFAULT_IMAGE_PROMPT}`,
    BASE64_IMAGE_VISIBILITY_RULES,
    BASE64_SIZE_CAP,
    BASE64_HARD_CAP_PROMPT.prompt,

    // 8) Video contracts and manifest hard gates
    STABLE_VIDEO_PROMPT.prompt,
    VIDEO_MANIFEST_POLICY,
    VIDEO_MANIFEST_HARD_GATE,
    HERO_VIDEO_DEFAULTS,

    // 9) Unified asset manifest enforcement (scans CMS pages/collections)
    ASSET_MANIFEST_ENFORCER_PROMPT,

    // 10) Quality gates (responsiveness, build, tests)
    RESPONSIVENESS_AUDIT_PROMPT,
    BUILD_PRECHECK_PROMPT,
    TESTING_AND_SMOKE_SUITE_PROMPT,

    // 11) Post-gen healing & console hard blockers
    POST_GEN_SELF_HEAL_INSPECTION_PROMPT,
    CONSOLE_ERROR_BLOCKER_PROMPT,

    // (Optional) Examples to bias correct CMS emission
    // CMS_EXAMPLES_PROMPT,

    // 12) Task echo (final context anchors)
    `USER_TASK: ${userprompt}`,
    `Task: ${userprompt}`,
  ].join("\n\n");
};


function collectImageUsages(appDir: string) {
  // scan .jsx/.js/.html/.css for /images/... and StableImg src props
  const exts = [".jsx", ".js", ".tsx", ".ts", ".html", ".css"];
  const root = path.join(appDir, "src");
  const hits = new Map<string, { reasons: Set<string>; alts: Set<string> }>();

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!exts.some(e => p.endsWith(e))) continue;

      const txt = fs.readFileSync(p, "utf8");

      // src="/images/..." or 'src="/images/..."'
      const imgRe = /src\s*=\s*["'](\/images\/[^"']+)["']/g;
      // StableImg src prop: src="/images/..."
      const stableRe = /<StableImg[^>]*\bsrc\s*=\s*["'](\/images\/[^"']+)["'][^>]*>/g;
      // alt text (best-effort)
      const altRe = /alt\s*=\s*["']([^"']+)["']/g;

      const reasonsInFile = new Set<string>();
      // heuristic reason from file path
      if (/hero|home|landing|index/i.test(p)) reasonsInFile.add("hero");
      if (/about|team/i.test(p)) reasonsInFile.add("team");
      if (/blog|post|article/i.test(p)) reasonsInFile.add("blog");
      if (/gallery|grid|cards/i.test(p)) reasonsInFile.add("gallery");
      if (/feature|product|services/i.test(p)) reasonsInFile.add("feature");

      let m;
      const add = (src: string) => {
        if (!hits.has(src)) hits.set(src, { reasons: new Set(), alts: new Set() });
        const entry = hits.get(src)!;
        reasonsInFile.forEach(r => entry.reasons.add(r));
        // try harvest nearby alt text quickly
        // (simple heuristic: run through altRe on the same file)
        let a;
        while ((a = altRe.exec(txt))) {
          const alt = (a[1] || "").trim();
          if (alt) entry.alts.add(alt);
        }
      };

      while ((m = imgRe.exec(txt))) add(m[1]);
      while ((m = stableRe.exec(txt))) add(m[1]);
    }
  }

  walk(root);
  return hits;
}
function loadManifest(appDir: string) {
  const p = path.join(appDir, "public", "image-manifest.json");
  if (!fs.existsSync(p)) return [];
  try { return JSON.parse(fs.readFileSync(p, "utf8")) || []; } catch { return []; }
}

function saveManifest(appDir: string, data: any[]) {
  const p = path.join(appDir, "public", "image-manifest.json");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
}

function guessMimeByExt(pathname: string) {
  const m = pathname.toLowerCase();
  if (m.endsWith(".png")) return "image/png";
  return "image/jpeg";
}
async function ensureManifestFromSource(appDir: string, userTask: string) {
  const used = collectImageUsages(appDir);
  const current: Array<{ path: string; prompt?: string; mime?: string; width?: number; height?: number; priority?: 0 | 1 }> = loadManifest(appDir);

  const byPath = new Map(current.map(i => [i.path, i]));
  const additions: any[] = [];

  for (const [srcPath, meta] of used) {
    if (!srcPath.startsWith("/images/")) continue;
    if (!byPath.has(srcPath)) {
      const reason = Array.from(meta.reasons).join(", ") || "generic";
      const alt = Array.from(meta.alts)[0] || "";
      const subjectHint = alt ? `Subject: ${alt}.` : "";
      const prompt =
        `${userTask}

Visual Intent: ${reason}.
${subjectHint}
${DEFAULT_IMAGE_PROMPT}
Output: cohesive with the rest of the site, production quality.`;

      additions.push({
        path: srcPath,
        prompt,
        mime: guessMimeByExt(srcPath),
        width: /hero|banner/i.test(reason) ? 1920 : 1600,
        height: /hero|banner/i.test(reason) ? 960 : 1066,
        priority: /hero/i.test(reason) ? 1 : 0,
      });
    }
  }

  if (additions.length > 0) {
    const next = [...current, ...additions];
    saveManifest(appDir, next);
    console.log(`🧩 image-manifest backfilled ${additions.length} item(s).`);
  } else {
    console.log("✅ image-manifest already covers all /images usages.");
  }
}
function extractFilesFromBoltArtifact(artifactText: string): string[] {
  if (!artifactText) return [];
  const re = /<boltAction\s+type="file"[^>]*\bfilePath="([^"]+)"/gi;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(artifactText)) !== null) out.push(m[1].replace(/^\.?\/*/, ""));
  return Array.from(new Set(out));
}

function parseFilesFromBoltArtifact(artifactText: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!artifactText) return map;

  // <boltAction type="file" filePath="..."> ... </boltAction>
  {
    const re = /<boltAction\s+type="file"[^>]*\bfilePath="([^"]+)"[^>]*>([\s\S]*?)<\/boltAction>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(artifactText)) !== null) {
      const rel = m[1].replace(/^\.?\/*/, "");
      const body = m[2];
      if (!map.has(rel)) map.set(rel, body);
    }
  }

  // <file path="..."> ... </file>
  {
    const re = /<file\b[^>]*\bpath="([^"]+)"[^>]*>([\s\S]*?)<\/file>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(artifactText)) !== null) {
      const rel = m[1].replace(/^\.?\/*/, "");
      const body = m[2];
      if (!map.has(rel)) map.set(rel, body);
    }
  }

  return map;
}

function emptyDir(dir: string) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

async function rehydrateProjectFromPrevArtifact(
  outputDir: string,
  prevArtifactText: string
) {
  if (!prevArtifactText) return;
  fs.mkdirSync(outputDir, { recursive: true });
  const files = parseFilesFromBoltArtifact(prevArtifactText);
  for (const [rel, body] of files) {
    const abs = path.join(outputDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body, "utf8");
  }
}

function prevArtifactContextBlock(prevArtifactText: string) {
  if (!prevArtifactText) return "";
  return `
# PREVIOUS_GENERATION (authoritative reference)
The following is exactly what was generated previously. Use it to decide which files must change.
<previousBoltArtifact>
${prevArtifactText}
</previousBoltArtifact>
`;
}


const hasArtifact = (s?: string): boolean =>
  /<boltArtifact[\s\S]*?<\/boltArtifact>/i.test(s || "");


function buildCanonicalPathMap(existingFiles: string[]) {
  // keys: lowercase full path and lowercase basename -> value: canonical path
  const map = new Map<string, string>();
  for (const rel of existingFiles) {
    const canon = rel.replace(/^\.?\/*/, "");
    const lcFull = canon.toLowerCase();
    map.set(lcFull, canon);

    const base = path.basename(canon);
    map.set(base.toLowerCase(), canon);

    // also map without extension (e.g. Home -> src/pages/Home.jsx)
    const baseNoExt = base.replace(/\.[^.]+$/, "");
    map.set(baseNoExt.toLowerCase(), canon);
  }
  return map;
}
function canonicalizePathIfKnown(rel: string, canonMap: Map<string, string>) {
  const clean = rel.replace(/^\.?\/*/, "");
  const lc = clean.toLowerCase();
  if (canonMap.has(lc)) return canonMap.get(lc)!;

  // try basename resolution
  const base = path.basename(clean).toLowerCase();
  if (canonMap.has(base)) return canonMap.get(base)!;

  const baseNoExt = base.replace(/\.[^.]+$/, "");
  if (canonMap.has(baseNoExt)) return canonMap.get(baseNoExt)!;

  return clean; // no remap
}
function fileIndexBlock(existingFiles: string[]) {
  if (!existingFiles.length) return "";
  const rows = existingFiles
    .map((f) => {
      const base = path.basename(f);
      return `- ${f}   (basename: ${base}, noext: ${base.replace(/\.[^.]+$/, "")})`;
    })
    .join("\n");
  return `
# FILE_INDEX (authoritative list of existing files; overwrite these if updating)
${rows}
`;
}

// ===== MAIN =====

export async function* generateWebsite(
  opts: GenerateWebsiteOptions
): AsyncGenerator<string> {
  const {
    userTask,
    projectId,
    projectData,
    bucketName,
    totalTimeoutMs,
    isUpdateCall = false,
    prevProjectContent = "", // full previous artifact (last message)
  } = opts;

  console.log("[start] websiteGenerator (API)...");

  // --- Paths & utils --------------------------------------------------------
  const PROJECT_ID = projectId || process.env.PROJECT_ID || `proj-${Date.now()}`;
  const OUTPUT_ROOT = "generator";
  const outputDir = path.join(process.cwd(), OUTPUT_ROOT, PROJECT_ID);

  const normalizeRelPath = (p: string) =>
    p.replace(/^\.?\/*/, "").replace(/^react-starter\//, "");

  function writeFileSafe(absPath: string, content: string | Buffer) {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content);
  }

  // --- Step 1: Rehydrate from previous artifact (for updates) ---------------
  if (isUpdateCall && prevProjectContent) {
    yield JSON.stringify({ status: "info", message: "Rehydrating previous project..." });
    fs.mkdirSync(outputDir, { recursive: true });
    emptyDir(outputDir); // clean slate
    await rehydrateProjectFromPrevArtifact(outputDir, prevProjectContent);
    yield JSON.stringify({ status: "info", message: "Rehydrate complete." });
  } else {
    // fresh generation: ensure empty dir
    fs.mkdirSync(outputDir, { recursive: true });
    emptyDir(outputDir);
  }

  // Determine existing files after rehydrate (used to mark created/updated)
  const existingFiles = ((): string[] => {
    if (isUpdateCall && prevProjectContent) {
      return extractFilesFromBoltArtifact(prevProjectContent);
    }
    // scan disk for fresh run (should be empty right now, but harmless)
    const files: string[] = [];
    (function walk(dir: string, base = "") {
      if (!fs.existsSync(dir)) return;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        const rel = path.join(base, ent.name).replace(/\\/g, "/");
        if (ent.isDirectory()) walk(full, rel);
        else files.push(rel);
      }
    })(outputDir);
    return files;
  })();
  const existedSet = new Set(existingFiles.map((p) => p.replace(/^\.?\/*/, "")));

  // --- Step 2: Put previous code & update guards into the prompt ------------
  const baseContext = buildContextPrompt(userTask); // your existing huge stack (unchanged)
  const updateGuards = isUpdateCall ? UPDATE_ANALYSIS_PROMPT(existingFiles) : "";
  const prevArtifactBlock = isUpdateCall ? prevArtifactContextBlock(prevProjectContent) : "";

  const projectDataBlock =
    projectData && Object.keys(projectData || {}).length
      ? `
PROJECT_DATA (authoritative; prioritize this for sitemap, sections, components, copy, assets, and metadata).
<projectData json="true">
${JSON.stringify(projectData, null, 2)}
</projectData>
`
      : "";

  const canonMap = buildCanonicalPathMap(existingFiles); // NEW

  const contextPrompt =
    `${updateGuards}\n` +
    `${prevArtifactBlock}\n` +
    `${fileIndexBlock(existingFiles)}\n` + // NEW: give model a concrete index
    `${baseContext}\n` +
    `${projectDataBlock}\n`;


  // --- Stream from the model (new changes only) -----------------------------
  const { iter } = await startStreamWith(MODEL, contextPrompt);

  // Streaming state
  let full = "";
  let rolling = "";
  const MAX_ROLLING = 4096;
  let inFile = false;
  let currentTag: "file" | "bolt" | null = null;
  let currentArtifactPath: string | null = null;
  let currentFinalRel: string | null = null;
  let fileText = "";
  let capturedBytes = 0;
  let sinceLastProgressBytes = 0;

  const filesEmitted = new Set<string>();
  const fileStatusMap = new Map<string, "created" | "updated">();

  const RE_FILE_OPEN = /<file\b[^>]*\bpath="([^"]+)"[^>]*>/i;
  const RE_FILE_CLOSE = /<\/file>/i;
  const RE_BOLT_OPEN = /<boltAction\b[^>]*\btype="file"[^>]*\bfilePath="([^"]+)"[^>]*>/i;
  const RE_BOLT_CLOSE = /<\/boltAction>/i;

  const PROGRESS_BYTE_STEP = 4096;

  for await (const chunk of iter) {
    const piece = (chunk as any)?.choices?.[0]?.delta?.content ?? "";
    if (!piece) continue;

    full += piece;
    // console.log(piece, "piece")
    if (!inFile) {
      rolling += piece;
      if (rolling.length > MAX_ROLLING) rolling = rolling.slice(-MAX_ROLLING);

      const mFile = RE_FILE_OPEN.exec(rolling);
      const mBolt = RE_BOLT_OPEN.exec(rolling);
      const m = mFile || mBolt;

      if (m) {
        inFile = true;
        currentTag = mFile ? "file" : "bolt";
        currentArtifactPath = m[1];
        const normalized = normalizeRelPath(currentArtifactPath);
        currentFinalRel = canonicalizePathIfKnown(normalized, canonMap);
        fileText = "";
        capturedBytes = 0;
        sinceLastProgressBytes = 0;

        const status: "created" | "updated" = existedSet.has(currentFinalRel)
          ? "updated"
          : "created";
        fileStatusMap.set(currentFinalRel, status);

        yield JSON.stringify({
          status: "file_started",
          file: currentFinalRel,
          isUpdate: status === "updated",
        });

        const openIdx = rolling.indexOf(m[0]);
        const afterOpen = rolling.slice(openIdx + m[0].length);
        rolling = "";
        if (afterOpen) {
          fileText += afterOpen;
          const n = Buffer.byteLength(afterOpen, "utf8");
          capturedBytes += n;
          sinceLastProgressBytes += n;
          if (sinceLastProgressBytes >= PROGRESS_BYTE_STEP) {
            yield JSON.stringify({
              status: "file_progress",
              file: currentFinalRel,
              bytes: capturedBytes,
            });
            sinceLastProgressBytes = 0;
          }
        }
        continue;
      }
      continue;
    }

    // inside file
    fileText += piece;
    const inc = Buffer.byteLength(piece, "utf8");
    capturedBytes += inc;
    sinceLastProgressBytes += inc;

    if (sinceLastProgressBytes >= PROGRESS_BYTE_STEP && currentFinalRel) {
      yield JSON.stringify({
        status: "file_progress",
        file: currentFinalRel,
        bytes: capturedBytes,
      });
      sinceLastProgressBytes = 0;
    }

    const CLOSE_RE = currentTag === "file" ? RE_FILE_CLOSE : RE_BOLT_CLOSE;
    const closeMatch = CLOSE_RE.exec(fileText);
    if (closeMatch && currentFinalRel) {
      const closeIdx = closeMatch.index;
      const closeLen = closeMatch[0].length;
      const body = fileText.slice(0, closeIdx);
      const remainder = fileText.slice(closeIdx + closeLen);

      const outAbs = path.join(outputDir, currentFinalRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, body, "utf8");
      filesEmitted.add(currentFinalRel);

      const size = fs.statSync(outAbs).size;
      const status = fileStatusMap.get(currentFinalRel) || "created";

      yield JSON.stringify({
        status: "file_completed",
        file: currentFinalRel,
        bytes: size,
        isUpdate: status === "updated",
      });

      inFile = false;
      currentTag = null;
      currentArtifactPath = null;
      currentFinalRel = null;
      fileText = "";
      capturedBytes = 0;
      sinceLastProgressBytes = 0;

      if (remainder) {
        rolling = remainder;
        if (rolling.length > MAX_ROLLING) rolling = rolling.slice(-MAX_ROLLING);
      }
    }
  }

  // --- Normalize & manifests (unchanged parts of your pipeline) ------------
  function promoteReactStarter(dir: string) {
    const from = path.join(dir, "react-starter");
    if (!fs.existsSync(from)) return;
    for (const entry of fs.readdirSync(from)) {
      const src = path.join(from, entry);
      const dest = path.join(dir, entry);
      if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      fs.renameSync(src, dest);
    }
    fs.rmSync(from, { recursive: true, force: true });
    console.log("📦 promoted react-starter/ → project root");
  }

  function findAppDir(root: string) {
    const pkgAtRoot = path.join(root, "package.json");
    if (fs.existsSync(pkgAtRoot)) return root;

    const entries = fs.readdirSync(root, { withFileTypes: true });
    const withPkg: Array<{ dir: string; hasBuild: boolean }> = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const p = path.join(root, e.name);
      const pkg = path.join(p, "package.json");
      if (fs.existsSync(pkg)) {
        try {
          const json = JSON.parse(fs.readFileSync(pkg, "utf8"));
          withPkg.push({ dir: p, hasBuild: !!json?.scripts?.build });
        } catch {
          withPkg.push({ dir: p, hasBuild: false });
        }
      }
    }
    const preferred = withPkg.find((x) => x.hasBuild) || withPkg[0];
    return preferred ? preferred.dir : root;
  }

  function patchPackageJson(appDir: string) {
    const pkgPath = path.join(appDir, "package.json");
    if (!fs.existsSync(pkgPath)) {
      // minimal fallback if missing
      fs.writeFileSync(pkgPath, JSON.stringify({
        name: "react-starter",
        private: true,
        version: "0.0.1",
        type: "module",
        scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
        dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
        devDependencies: { vite: "5.4.11", "@vitejs/plugin-react": "4.3.4" }
      }, null, 2), "utf8");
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

  promoteReactStarter(outputDir);
  const appDir = findAppDir(outputDir);

  rewriteVideoPaths(appDir);
  await ensureManifestFromSource(appDir, userTask);
  await ensureVideoManifestFromSource(appDir);
  ensurePosterInImageManifest(appDir, userTask);
  await processImageManifest(appDir);
  await processVideoManifest(appDir);
  assertVideoFilesExist(appDir);

  // any additional files discovered during normalization → mark created/updated
  const EXT_OK = [".jsx", ".js", ".tsx", ".ts", ".css", ".json", ".html", ".md"];
  const IGNORE_DIRS = new Set(["node_modules", "dist", ".next", "build", ".git", ".cache"]);
  const lateFiles: string[] = [];
  (function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (IGNORE_DIRS.has(ent.name)) continue;
        walk(p);
      } else if (EXT_OK.some((e) => p.endsWith(e))) lateFiles.push(p);
    }
  })(appDir);

  for (const abs of lateFiles) {
    const rel = path.relative(appDir, abs).replace(/\\/g, "/");
    if (filesEmitted.has(rel)) continue;
    filesEmitted.add(rel);
    const status: "created" | "updated" = existedSet.has(rel) ? "updated" : "created";
    fileStatusMap.set(rel, status);
    yield JSON.stringify({
      status: "file_completed",
      file: rel,
      bytes: fs.statSync(abs).size,
      isUpdate: status === "updated",
    });
  }

  // --- Step 4.5: COLLECT + PERSIST CMS DATA (FIXED collections) -------------
  function readJsonIfExists(p: string) {
    try {
      if (fs.existsSync(p)) {
        const txt = fs.readFileSync(p, "utf8");
        return JSON.parse(txt);
      }
    } catch {}
    return undefined;
  }

  function readPages(dir: string) {
    const out: Record<string, any> = {};
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
      const slug = ent.name.replace(/\.json$/i, "");
      const data = readJsonIfExists(path.join(dir, ent.name));
      if (data !== undefined) out[slug] = data;
    }
    return out;
  }

  // NEW: flexible collections reader — supports both flat files and subfolders
  function readCollectionsFlexible(dir: string) {
    const out: Record<string, any[]> = {};
    if (!fs.existsSync(dir)) return out;

    // A) flat files: cms/collections/<name>.json
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.endsWith(".json")) {
        const name = ent.name.replace(/\.json$/i, "");
        try {
          const raw = fs.readFileSync(path.join(dir, ent.name), "utf8");
          const data = JSON.parse(raw);
          out[name] = Array.isArray(data) ? data : [data];
        } catch {
          // ignore bad JSON
        }
      }
    }

    // B) subfolders: cms/collections/<name>/*.json
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const collName = ent.name;
      const collDir = path.join(dir, collName);
      const rows: any[] = [];
      for (const file of fs.readdirSync(collDir, { withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith(".json")) continue;
        try {
          const row = JSON.parse(
            fs.readFileSync(path.join(collDir, file.name), "utf8")
          );
          if (Array.isArray(row)) rows.push(...row);
          else rows.push(row);
        } catch {
          // ignore bad JSON
        }
      }
      if (rows.length) {
        out[collName] = (out[collName] || []).concat(rows);
      }
    }

    return out;
  }

  // Merge helper for objects with array values
  function mergeObjects<T extends Record<string, any>>(a: T, b: T): T {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) {
      if (Array.isArray(v)) out[k] = Array.isArray(out[k]) ? [...out[k], ...v] : [...v];
      else if (v && typeof v === "object") out[k] = { ...(out[k] || {}), ...v };
      else out[k] = v;
    }
    return out as T;
  }

  // Look in multiple locations and merge (covers most starter templates)
  const rootsToScan = [
    appDir,                       // appDir/cms/...
    path.join(appDir, "public"),  // appDir/public/cms/...
    path.join(appDir, "src"),     // appDir/src/cms/...
  ];

  let pagesAgg: Record<string, any> = {};
  let collectionsAgg: Record<string, any[]> = {};

  for (const root of rootsToScan) {
    const pDir = path.join(root, "cms", "pages");
    const cDir = path.join(root, "cms", "collections");

    pagesAgg = mergeObjects(pagesAgg, readPages(pDir));
    collectionsAgg = mergeObjects(collectionsAgg, readCollectionsFlexible(cDir));
  }

  const imageManifestPath = path.join(appDir, "public", "image-manifest.json");
  const videoManifestPath = path.join(appDir, "public", "video-manifest.json");

  const cmsData = {
    pages: pagesAgg,
    collections: collectionsAgg,
    manifests: {
      images: readJsonIfExists(imageManifestPath) || {},
      videos: readJsonIfExists(videoManifestPath) || {},
    },
  };

  // Persist CMS data on the Project document
  await ProjectModel.findByIdAndUpdate(projectId, { cmsData }, { new: false });
  yield JSON.stringify({ status: "info", message: "CMS data (pages + collections) updated in project." });

  // --- Step 5: Install dependencies for the updated response ----------------
  try {
    if (fs.existsSync(path.join(appDir, "node_modules"))) {
      execSync("rm -rf node_modules", { cwd: appDir, stdio: "ignore" });
    }
    if (fs.existsSync(path.join(appDir, "package-lock.json"))) {
      execSync("rm -f package-lock.json", { cwd: appDir, stdio: "ignore" });
    }
    if (fs.existsSync(path.join(appDir, "pnpm-lock.yaml"))) {
      execSync("rm -f pnpm-lock.yaml", { cwd: appDir, stdio: "ignore" });
    }
    if (fs.existsSync(path.join(appDir, "yarn.lock"))) {
      execSync("rm -f yarn.lock", { cwd: appDir, stdio: "ignore" });
    }
  } catch {}

  patchPackageJson(appDir);

  yield JSON.stringify({ status: "dependencies_install_start", message: "Installing dependencies..." });
  execSync("npm i --no-audit --no-fund", { cwd: appDir, stdio: "ignore" });
  yield JSON.stringify({ status: "dependencies_install_complete", message: "Dependencies installed" });

  // --- Step 6: Build + deploy ----------------------------------------------
  yield JSON.stringify({ status: "build_start", message: "Building website..." });
  execSync("npm run build", { cwd: appDir, stdio: "ignore" });
  yield JSON.stringify({ status: "build_complete", message: "Build completed" });

  (function copyCmsIntoDist() {
    const src = path.join(appDir, "cms");
    const dest = path.join(appDir, "dist", "cms");
    if (!fs.existsSync(src)) return;

    fs.mkdirSync(dest, { recursive: true });
    (function walk(from: string, to: string) {
      for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const s = path.join(from, entry.name);
        const d = path.join(to, entry.name);
        if (entry.isDirectory()) {
          fs.mkdirSync(d, { recursive: true });
          walk(s, d);
        } else {
          fs.copyFileSync(s, d);
        }
      }
    })(src, dest);
    console.log("📦 Copied /cms → dist/cms");
  })();

  const resolvedBucket =
    bucketName || process.env.S3_TEMP_BUCKET_NAME || process.env.AWS_S3_BUCKET || "";
  if (!resolvedBucket) throw new Error("Bucket is required (pass body.bucket or set S3_TEMP_BUCKET_NAME / AWS_S3_BUCKET).");

  yield JSON.stringify({ status: "upload_start", bucket: resolvedBucket });

  try {
    await s3Client.send(new HeadBucketCommand({ Bucket: resolvedBucket }));
  } catch (error: any) {
    if (error.name === "NotFound" || error.name === "Forbidden") {
      await s3Client.send(new CreateBucketCommand({ Bucket: resolvedBucket }));
    } else {
      throw error;
    }
  }

  // (Keep existing hardening)
  await updateS3BucketPolicy(resolvedBucket);
  await setS3WebsiteConfiguration(resolvedBucket);
  await setS3LifecyclePolicy(resolvedBucket);

  const distDir = path.join(appDir, "dist");
  if (!fs.existsSync(distDir)) {
    const listing = fs.readdirSync(appDir).join(", ");
    throw new Error(`dist directory not found at ${distDir}. Contents of appDir: ${listing}`);
  }

  await uploadDirectoryToS3(distDir, resolvedBucket, `${PROJECT_ID}/`);
  yield JSON.stringify({ status: "upload_done" });

  yield JSON.stringify({ status: "deploying", message: "Creating/using CloudFront distribution..." });
  const { id: oacId } = await getOrCreateGlobalOAC();
  const { id: distributionId, domain: cfDomain } =
    await createCloudFrontDistribution(resolvedBucket, PROJECT_ID, oacId);
  if (distributionId) {
    yield JSON.stringify({ status: "cloudfront_invalidation_start", message: "Invalidating CDN cache…" });
    try {
      const invalidationId = await invalidateCloudFront(distributionId, ["/*"]);
      yield JSON.stringify({ status: "cloudfront_invalidation_complete", message: `Invalidation: ${invalidationId || "OK"}` });
    } catch (e: any) {
      yield JSON.stringify({ status: "cloudfront_invalidation_error", message: e?.message || "Invalidation failed" });
    }
  }
  const s3Url = `http://${resolvedBucket}.s3-website.${process.env.AWS_REGION}.amazonaws.com/${PROJECT_ID}/`;

  await ProjectModel.findByIdAndUpdate(projectId, {
    s3Url,
    cloudfrontUrl: `https://${cfDomain}`,
  });

  const live = await waitForCloudFront(
    PROJECT_ID,
    `https://${cfDomain}/`,
    { totalTimeoutMs: 120_000, intervalMs: 5_000, perCheckTimeoutMs: 4_000 }
  );
  yield JSON.stringify({ status: "deploying_done", url: `https://${cfDomain}/`, live });

  // Build final created/updated summary for frontend
  const fileSummaries = Array.from(filesEmitted).map((file) => ({
    file,
    status: fileStatusMap.get(file) || (existedSet.has(file) ? "updated" : "created"),
  }));

  // Save chat
  const userMsg: ChatMessage = { role: "user", content: userTask };
  const assistantMsg: ChatMessage = {
    role: "assistant",
    content: `
      Your website is ready!
      <div class="preview-container">
        <p><a href="https://${cfDomain}" target="_blank" rel="noopener noreferrer" class="preview-link">Open Preview</a></p>
      </div>`,
  };

  function parseFilesFromBoltArtifact(text: string): Map<string, string> {
    const map = new Map<string, string>();
    if (!text) return map;

    const reBolt = /<boltAction\s+type="file"[^>]*\bfilePath="([^"]+)"[^>]*>([\s\S]*?)<\/boltAction>/gi;
    let m: RegExpExecArray | null;
    while ((m = reBolt.exec(text)) !== null) {
      const rel = m[1].replace(/^\.?\/*/, "");
      map.set(rel, m[2]);
    }

    const reFile = /<file\b[^>]*\bpath="([^"]+)"[^>]*>([\s\S]*?)<\/file>/gi;
    while ((m = reFile.exec(text)) !== null) {
      const rel = m[1].replace(/^\.?\/*/, "");
      if (!map.has(rel)) map.set(rel, m[2]);
    }
    return map;
  }

  /** Serialize a map back to a minimal, valid <boltArtifact>. */
  function serializeBoltArtifact(allFiles: Map<string, string>): string {
    const parts: string[] = [];
    parts.push(`<boltArtifact title="Merged Website" id="merged-website">`);
    for (const [rel, body] of allFiles) {
      parts.push(
        ` <boltAction type="file" filePath="${rel}">\n${body}\n </boltAction>\n`
      );
    }
    parts.push(`</boltArtifact>`);
    return parts.join("\n");
  }

  /** Merge prior artifact with new streamed artifact text (new wins). */
  function buildMergedArtifact(prevText: string, newText: string): string {
    try {
      const prev = parseFilesFromBoltArtifact(prevText);
      const next = parseFilesFromBoltArtifact(newText);
      const merged = new Map(prev);
      for (const [rel, body] of next) merged.set(rel, body); // overwrite or add
      if (merged.size === 0) {
        // fallback if parsing failed—still keep both
        return `${prevText}\n\n${newText}`;
      }
      return serializeBoltArtifact(merged);
    } catch {
      // ultra-safe fallback
      return `${prevText}\n\n${newText}`;
    }
  }

  const combinedArtifact =
    isUpdateCall && prevProjectContent
      ? buildMergedArtifact(prevProjectContent, full)
      : full;

  await saveChatMessage(projectId, userMsg, combinedArtifact, [], []);
  await saveChatMessage(projectId, assistantMsg, combinedArtifact, [], fileSummaries);

  // GitHub push
  yield JSON.stringify({ status: "github_push_start", message: "Pushing generated project to GitHub…" });
  await pushProjectToGithub(projectId, appDir);
  yield JSON.stringify({ status: "github_push_complete", message: "GitHub push finished." });

  // Final
  yield JSON.stringify({
    status: "complete",
    s3Url,
    cloudfrontUrl: `https://${cfDomain}`,
  });

  return {
    projectId: PROJECT_ID,
    s3Prefix: `s3://${resolvedBucket}/${PROJECT_ID}/`,
    cloudfrontUrl: `https://${cfDomain}/`,
    live,
    task: userTask,
  };
}


