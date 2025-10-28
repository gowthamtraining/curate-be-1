import fs from "fs";
import path from "path";
import { execSync, spawn } from "child_process";
import { config } from "dotenv";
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
import { basePrompt } from "./basePrompt";
import { emitS3Url } from "./socketService";
import { saveChatMessage } from "./chatUtils";
import { pushProjectToGithub } from "../controllers/deployment.controller";
import { ProjectModel } from "../models/project.model";
import { estimateTokens } from "./global";
import { deductTokens } from "../services/token.service";

config();

/* ---------- Stream types ---------- */
type StreamChunk = { choices: [{ delta: { content: string } }] };

/* ---------- Chat message types ---------- */
interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}
interface Message {
  role: "user" | "assistant";
  content: string;
}

/* ---------- Constants ---------- */
const API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const fetchFn: any = (globalThis as any).fetch;
const candidateModels = [
  process.env.GEMINI_MODEL || "gemini-live-2.5-flash-preview",
  "gemini-2.0-flash-preview",
  "gemini-2.5-pro-flash-preview", // SSE fallback
];

/* ---------- Single-flight lock ---------- */
const projectLocks = new Map<string, Promise<any>>();
export async function runExclusive<T>(
  projectId: string,
  job: () => Promise<T>
): Promise<T> {
  if (projectLocks.has(projectId))
    throw new Error(`Generation already running for projectId=${projectId}`);
  const p = (async () => {
    try {
      return await job();
    } finally {
      projectLocks.delete(projectId);
    }
  })();
  projectLocks.set(projectId, p);
  return p;
}

const cancellationSignals = new Map<string, boolean>();
const activeStreams = new Map<string, () => void>();

export function requestCancellation(projectId: string): void {
  console.log(`Cancellation requested for project: ${projectId}`);

  // Set the cancellation signal
  cancellationSignals.set(projectId, true);

  // Stop the AI stream to prevent more tokens
  const stopFn = activeStreams.get(projectId);
  if (stopFn) {
    console.log(`Stopping AI stream for project: ${projectId}`);
    stopFn();
    activeStreams.delete(projectId);
  }
}

/**
 * Clear cancellation signal (called when generation completes or errors)
 */
function clearCancellation(projectId: string): void {
  cancellationSignals.delete(projectId);
  activeStreams.delete(projectId);
}

/**
 * Check if cancellation was requested
 */
function isCancelled(projectId: string): boolean {
  return cancellationSignals.get(projectId) === true;
}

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
      const contentType =
        (mime.lookup(item) as string) || "application/octet-stream";
      const cacheControl = "public, max-age=2592000, must-revalidate";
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
      `Warning: Could not set S3 lifecycle rule for ${bucketName}. Manual cleanup might be required: ${
        (error as Error).message
      }`
    );
  }
};

/* ---------- Validation ---------- */
function validateDataJsContent(content: string): boolean {
  try {
    const trimmed = content.trim();
    const hasPageData = /(const|export const)\s+pageData\s*=\s*\{/.test(
      content
    );
    const hasCollectionItems =
      /(const|export const)\s+collectionItems\s*=\s*\[/.test(content);
    const hasExport =
      /export\s*\{[^}]*pageData[^}]*\}/.test(content) ||
      /export\s*\{[^}]*collectionItems[^}]*\}/.test(content);
    const hasPlaceholder =
      /(skeletal structure|needs to be fleshed out|placeholders|to be implemented|TODO|FIXME)/i.test(
        content
      );
    return (
      hasPageData &&
      hasCollectionItems &&
      hasExport &&
      trimmed.length > 500 &&
      !hasPlaceholder
    );
  } catch {
    return false;
  }
}
function validatePackageJsonContent(content: string): boolean {
  try {
    const pkg = JSON.parse(content);
    const scriptsOk =
      pkg?.scripts?.build && pkg?.scripts?.dev && pkg?.scripts?.preview;
    const has = (n: string) =>
      pkg.dependencies?.[n] || pkg.devDependencies?.[n];
    const depsOk = [
      "react",
      "react-dom",
      "vite",
      "tailwindcss",
      "postcss",
      "autoprefixer",
      "@vitejs/plugin-react",
      "prop-types",
    ].every(has);
    return Boolean(scriptsOk && depsOk);
  } catch {
    return false;
  }
}
function validateFileContent(filePath: string, content: string): boolean {
  const ext = path.extname(filePath);
  switch (ext) {
    case ".js":
    case ".jsx":
      return !/(skeletal structure|needs to be fleshed out|placeholders|to be implemented|TODO|FIXME)/i.test(
        content
      );
    case ".json":
      try {
        JSON.parse(content);
        return true;
      } catch {
        return false;
      }
    case ".css":
      return /@tailwind\s+base|@tailwind\s+components|@tailwind\s+utilities/.test(
        content
      );
    default:
      return content.length > 50;
  }
}
function validateCompleteGeneration(outputDir: string): boolean {
  const required = [
    "package.json",
    "vite.config.js",
    "tailwind.config.js",
    "postcss.config.cjs",
    "index.html",
    "src/main.jsx",
    "src/App.jsx",
    "src/components/Renderer.jsx",
    "src/data/data.js",
    "src/index.css",
  ];
  const allFilesExist = required.every((f) =>
    fs.existsSync(path.join(outputDir, f))
  );
  if (!allFilesExist) return false;
  try {
    const pkgValid = validatePackageJsonContent(
      fs.readFileSync(path.join(outputDir, "package.json"), "utf8")
    );
    const dataValid = validateDataJsContent(
      fs.readFileSync(path.join(outputDir, "src/data/data.js"), "utf8")
    );
    const othersValid = required
      .filter((f) => f !== "package.json" && f !== "src/data/data.js")
      .every((f) => {
        try {
          return validateFileContent(
            f,
            fs.readFileSync(path.join(outputDir, f), "utf8")
          );
        } catch {
          return false;
        }
      });
    return pkgValid && dataValid && othersValid;
  } catch {
    return false;
  }
}

/* ---------- Delta scrubber (hardened) ---------- */
function sanitizeModelChunk(raw: string): string {
  if (!raw) return raw;
  let s = raw.replace(/\r/g, "");

  // Kill standalone "delta" lines and "deltadelta" artifacts
  s = s.replace(/(^|\n)\s*delta\s*(?=\n|$)/g, (_m, p1) => (p1 ? "\n" : ""));
  s = s.replace(/deltadelta\s*/g, ""); // Remove deltadelta artifacts

  // Glue tokens split by "delta\n"
  s = s.replace(/-\s*delta\s*\n\s*(\d)/g, "-$1");
  s = s.replace(/([A-Za-z0-9_-])\s*delta\s*\n\s*([A-Za-z0-9_-])/g, "$1$2");

  // URLs and protocols
  s = s.replace(/w3\s*delta\s*\.org/g, "w3.org");
  s = s.replace(/(https?):\s*delta\s*\n?\s*\/\s*\/?/gi, "$1://");
  s = s.replace(/(https?):\s*\/\s*\/?/gi, "$1://");

  // Strings and IDs
  s = s.replace(/(":)\s*"?\s*delta\s*\n?\s*/g, '$1 "');
  s = s.replace(/("id":\s*")([^"]*?)\s*delta\s*\n?\s*([^"]*?)(")/g, "$1$2$3$4");

  // Extra inline fixes (common JSX/SVG/Tailwind cases)
  s = s.replace(/\s+delta\s+-\s*([A-Za-z0-9_-]+)/g, "-$1"); // " delta -md" -> "-md"
  s = s.replace(/(viewBox)\s*delta\s*=/g, "$1="); // SVG viewBox
  s = s.replace(/(stroke(?:Linecap|Linejoin|Width))\s*delta\s*=/g, "$1="); // SVG stroke*
  s = s.replace(/(focus:ring)\s*delta\s*-\s*(\d)/g, "$1-$2"); // focus:ring-2
  s = s.replace(/([A-Za-z0-9_-])\s+delta\s+([A-Za-z0-9_-])/g, "$1 $2"); // words split by " delta "

  // Final generic sweep - more aggressive cleanup
  s = s.replace(/\s*delta\s*\n\s*/g, ""); // collapse leftover
  s = s.replace(/-\s+(\d)/g, "-$1"); // "- 2" -> "-2"
  s = s.replace(/\s*deltadelta\s*/g, " "); // Remove any remaining deltadelta
  s = s.replace(/\bdelta\b/g, ""); // Remove any standalone "delta" words

  return s;
}

async function postprocessFile(fullPath: string) {
  try {
    const txt = fs.readFileSync(fullPath, "utf8");
    const fixed = sanitizeModelChunk(txt);
    if (fixed !== txt) fs.writeFileSync(fullPath, fixed, "utf8");
  } catch (error) {
    console.error("Error:", error);
  }
}

/* ---------- WS/SSE adapter (cancellable) ---------- */
function rawToString(raw: any): string {
  if (typeof raw === "string") return raw;
  if (raw instanceof Buffer) return raw.toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  if (Array.isArray(raw))
    return Buffer.concat(raw as Buffer[]).toString("utf8");
  if (raw && typeof raw.toString === "function") return raw.toString();
  return "";
}

async function startStreamWith(
  modelName: string,
  contextPrompt: string
): Promise<{ iter: AsyncGenerator<StreamChunk, any, any>; stop: () => void }> {
  if (!GEMINI_API_KEY) throw new Error("Missing GEMINI_API_KEY");

  const wantsLive = /live/i.test(modelName) || /-live-/.test(modelName);

  if (wantsLive) {
    const { default: WebSocket } = await import("ws");
    const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
      GEMINI_API_KEY
    )}`;

    const ws = new WebSocket(url);
    let stopped = false;

    await new Promise<void>((resolve, reject) => {
      // Keepalive ping to prevent idle disconnects
      let _ka: NodeJS.Timeout | null = null;
      ws.once("open", () => {
        try {
          _ka = setInterval(() => {
            try {
              if (ws.readyState === ws.OPEN) (ws as any).ping?.();
            } catch {}
          }, 20000);
        } catch {}
      });
      ws.once("close", () => {
        if (_ka) clearInterval(_ka);
      });
      ws.once("error", () => {
        if (_ka) clearInterval(_ka);
      });

      ws.once("open", resolve);
      ws.once("error", reject);
    });

    ws.send(
      JSON.stringify({
        setup: {
          model: `models/${modelName}`,
          generationConfig: { responseModalities: ["TEXT"] },
        },
      })
    );

    await new Promise<void>((resolve) => {
      const handler = (raw: any) => {
        try {
          const evt = JSON.parse(rawToString(raw));
          if (evt?.setupComplete) {
            ws.off("message", handler);
            resolve();
          }
        } catch (error) {
          console.error("Error:", error);
        }
      };
      ws.on("message", handler);
    });

    ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: contextPrompt }] }],
          turnComplete: true,
        },
      })
    );

    const queue: string[] = [];
    let done = false;

    ws.on("message", (raw: any) => {
      if (stopped) return;
      try {
        const msg = JSON.parse(rawToString(raw));
        const sc = msg?.serverContent;
        if (sc?.modelTurn?.parts?.length) {
          for (const p of sc.modelTurn.parts) {
            if (typeof p.text === "string" && p.text.length) queue.push(p.text);
          }
        }
        if (sc?.turnComplete) done = true;
      } catch (error) {
        console.error("Error:", error);
      }
    });

    async function* gen(): AsyncGenerator<StreamChunk, any, any> {
      while (!done || queue.length) {
        if (stopped) break;
        if (!queue.length) {
          await new Promise((r) => setTimeout(r, 10));
          continue;
        }
        const t = queue.shift()!;
        const choices: StreamChunk["choices"] = [{ delta: { content: t } }];
        yield { choices };
      }
      try {
        ws.close();
      } catch (error) {
        console.error("Error:", error);
      }
    }

    return {
      iter: gen(),
      stop: () => {
        stopped = true;
        try {
          ws.close();
        } catch (error) {
          console.error("Error:", error);
        }
      },
    };
  }

  // SSE fallback
  const controller = new AbortController();
  const signal = controller.signal;

  const resp = await fetchFn(
    `${API_ROOT}/models/${encodeURIComponent(
      modelName
    )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(GEMINI_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: contextPrompt }] }],
        generationConfig: {},
      }),
      signal,
    }
  );
  if (!resp || !resp.ok || !resp.body)
    throw new Error(`SSE request failed: ${resp?.status} ${resp?.statusText}`);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();

  async function* gen(): AsyncGenerator<StreamChunk, any, any> {
    let buf = "";
    while (true) {
      const { value, done } = await reader
        .read()
        .catch(() => ({ value: undefined, done: true }));
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let idx: number;
      while ((idx = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line || line.startsWith(":") || !line.startsWith("data:"))
          continue;

        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return;

        try {
          const evt = JSON.parse(payload);
          const parts = evt?.candidates?.[0]?.content?.parts ?? [];
          for (const p of parts) {
            if (typeof p.text === "string" && p.text.length) {
              const choices: StreamChunk["choices"] = [
                { delta: { content: p.text } },
              ];
              yield { choices };
            }
          }
        } catch (error) {
          console.error("Error:", error);
        }
      }
    }
    try {
      await reader.cancel();
    } catch (error) {
      console.error("Error:", error);
    }
  }

  return {
    iter: gen(),
    stop: () => {
      try {
        controller.abort();
      } catch (error) {
        console.error("Error:", error);
      }
    },
  };
}

/* ---------- Install deps ---------- */
const REQUIRED_DEPS = ["react", "react-dom"];
const REQUIRED_DEV_DEPS = [
  "vite",
  "tailwindcss",
  "postcss",
  "autoprefixer",
  "@vitejs/plugin-react",
  "prop-types",
];
function hasDep(nodeModulesPath: string, dep: string): boolean {
  try {
    return fs.existsSync(path.join(nodeModulesPath, dep));
  } catch {
    return false;
  }
}
function ensurePackages(
  outputDir: string,
  pkgs: string[],
  projectId: string,
  isDev = false
) {
  if (isCancelled(projectId)) {
    throw new Error("GENERATION_CANCELLED");
  }

  const flag = isDev ? "-D" : "";
  const toInstall: string[] = [];
  const nodeModulesPath = path.join(outputDir, "node_modules");
  for (const p of pkgs) if (!hasDep(nodeModulesPath, p)) toInstall.push(p);
  if (toInstall.length === 0) return;
  execSync(`npm i ${flag} ${toInstall.join(" ")} --force --legacy-peer-deps`, {
    cwd: outputDir,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "development" },
  });
}
function captureNpmInstallErrors(outputDir: string, projectId: string): string {
  if (isCancelled(projectId)) {
    throw new Error("GENERATION_CANCELLED");
  }

  try {
    const npmCacheDir = path.join(outputDir, ".npm-cache");
    if (!fs.existsSync(npmCacheDir)) fs.mkdirSync(npmCacheDir);

    const installLog = execSync("npm install --force --legacy-peer-deps 2>&1", {
      cwd: outputDir,
      encoding: "utf-8",
      env: {
        ...process.env,
        NODE_ENV: "development",
        npm_config_cache: npmCacheDir,
        npm_config_legacy_peer_deps: "true",
        npm_config_force: "true",
      },
    });

    // Check if installation failed
    if (
      installLog.includes("error") ||
      installLog.includes("Error") ||
      installLog.includes("failed") ||
      installLog.includes("Failed") ||
      installLog.includes("ERR!")
    ) {
      return installLog;
    }
    return "";
  } catch (error: any) {
    return (
      error.stdout?.toString() || error.stderr?.toString() || error.message
    );
  }
}

// Modify the installDependencies function to use the error capture
function installDependencies(outputDir: string, projectId: string): string {
  if (isCancelled(projectId)) {
    throw new Error("GENERATION_CANCELLED");
  }

  const npmCacheDir = path.join(outputDir, ".npm-cache");
  if (!fs.existsSync(npmCacheDir)) fs.mkdirSync(npmCacheDir);

  try {
    execSync("npm cache clean --force", { stdio: "inherit" });
  } catch (error) {
    console.error("Error: npm cache clean failed", error);
  }

  if (isCancelled(projectId)) {
    throw new Error("GENERATION_CANCELLED");
  }

  // Capture installation output for error detection
  const installError = captureNpmInstallErrors(outputDir, projectId);
  if (installError) {
    throw new Error(`npm install failed: ${installError}`);
  }

  ensurePackages(outputDir, REQUIRED_DEPS, projectId, false);
  ensurePackages(outputDir, REQUIRED_DEV_DEPS, projectId, true);

  const nodeModulesPath = path.join(outputDir, "node_modules");
  const essentials = [...REQUIRED_DEPS, ...REQUIRED_DEV_DEPS];
  const missing = essentials.filter((d) => !hasDep(nodeModulesPath, d));

  if (missing.length > 0) {
    throw new Error(
      `Missing dependencies after install: ${missing.join(", ")}`
    );
  }

  return ""; // Return empty string if no errors
}

//#region cloudfront

function normalizeS3Domain(domain: string): string {
  const d = domain.trim().toLowerCase();
  // Handle both global and regional REST endpoints
  // e.g., my-bucket.s3.amazonaws.com OR my-bucket.s3.ap-south-1.amazonaws.com
  return d.replace(/^(.+)\.s3(-website)?\./, (_m, p1) => `${p1}.s3.`); // ensure not website
}

async function findDistributionByS3Origin(
  bucketName: string,
  projectId: string
): Promise<
  import("aws-sdk/clients/cloudfront").DistributionSummary | undefined
> {
  const wantedDomainA = normalizeS3Domain(`${bucketName}.s3.amazonaws.com`);
  const wantedDomainB = normalizeS3Domain(
    `${bucketName}.s3.${process.env.AWS_REGION || ""}.amazonaws.com`
  );
  const wantedPath = `/${projectId}`.replace(/\/+$/, ""); // strip trailing slash

  let marker: string | undefined = undefined;
  do {
    // FIX: Add proper type annotation for page
    const page: import("aws-sdk/clients/cloudfront").ListDistributionsResult =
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

// --- UPDATED: createCloudFrontDistribution that reuses existing bound CF if present
const createCloudFrontDistribution = async (
  bucketName: string,
  projectId: string,
  oaiId: string
): Promise<string> => {
  const callerReference = `${projectId}-${Date.now()}`;
  const originId = `${bucketName}-origin`;

  const desiredDistributionConfig = {
    CallerReference: callerReference,
    Aliases: {
      Quantity: 0,
      Items: [],
    },
    DefaultRootObject: "index.html",
    Comment: `${projectId} (Created by Curate 2.0 | dev)`,
    Enabled: true,
    Origins: {
      Quantity: 1,
      Items: [
        {
          Id: originId,
          DomainName: `${bucketName}.s3.amazonaws.com`,
          OriginPath: `/${projectId}`,
          // OAC replaces OAI:
          S3OriginConfig: { OriginAccessIdentity: "" },
          OriginAccessControlId: oaiId,
          CustomHeaders: {
            Quantity: 0,
            Items: [],
          },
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
        CachedMethods: {
          Quantity: 2,
          Items: ["GET", "HEAD"],
        },
      },
      ForwardedValues: {
        QueryString: false,
        Cookies: { Forward: "none" },
        Headers: { Quantity: 0, Items: [] },
        QueryStringCacheKeys: { Quantity: 0, Items: [] },
      },
      TrustedSigners: { Enabled: false, Quantity: 0 },
      SmoothStreaming: false,
      DefaultTTL: 86400,
      MaxTTL: 31536000,
      Compress: true,
      FieldLevelEncryptionId: "",
      LambdaFunctionAssociations: { Quantity: 0, Items: [] },
    },
    PriceClass: "PriceClass_100",
    CustomErrorResponses: {
      Quantity: 2,
      Items: [
        {
          ErrorCode: 403,
          ResponsePagePath: "/index.html",
          ResponseCode: "200",
          ErrorCachingMinTTL: 0,
        },
        {
          ErrorCode: 404,
          ResponsePagePath: "/index.html",
          ResponseCode: "200",
          ErrorCachingMinTTL: 0,
        },
      ],
    },

    ViewerCertificate: {
      CloudFrontDefaultCertificate: true,
    },
  };

  try {
    console.log("Attempting to create/update CloudFront distribution...");
    // 1) STRICT RULE: If an existing distribution already uses this S3 origin + OriginPath,
    //    RETURN it (do not create a new distribution, do not change the URL).
    const boundDist = await findDistributionByS3Origin(bucketName, projectId);
    if (boundDist) {
      console.log(
        `Reusing existing distribution already bound to this S3 origin: ${boundDist.Id} (${boundDist.DomainName})`
      );
      return boundDist.DomainName || "";
    }

    // 2) Otherwise fall back to your previous logic: try update based on comment match; else create.
    const listDistResponse = await cloudfrontClient
      .listDistributions()
      .promise();
    const existingDistribution = listDistResponse.DistributionList?.Items?.find(
      (dist) =>
        dist.Comment?.includes(`${projectId} (Created by Curate 2.0 | dev)`)
    );

    if (existingDistribution) {
      console.log(
        `Found existing distribution ${existingDistribution.Id}. Attempting to update.`
      );
      const getDistConfigResponse = await cloudfrontClient
        .getDistributionConfig({ Id: existingDistribution.Id })
        .promise();

      const currentConfigForUpdate = {
        ...getDistConfigResponse.DistributionConfig!,
        ...desiredDistributionConfig,
      };

      const updateResponse = await cloudfrontClient
        .updateDistribution({
          DistributionConfig: currentConfigForUpdate,
          Id: existingDistribution.Id,
          IfMatch: getDistConfigResponse.ETag,
        })
        .promise();

      console.log(
        `Updated CloudFront distribution: ${updateResponse.Distribution?.DomainName}`
      );
      return updateResponse.Distribution?.DomainName || "";
    } else {
      const createResponse = await cloudfrontClient
        .createDistribution({
          DistributionConfig: desiredDistributionConfig,
        })
        .promise();

      if (!createResponse.Distribution?.DomainName) {
        throw new Error(
          "CloudFront distribution creation failed: No DomainName returned."
        );
      }
      console.log(
        `Created CloudFront distribution: ${createResponse.Distribution.DomainName}`
      );
      return createResponse.Distribution.DomainName;
    }
  } catch (error) {
    console.error("Error creating/updating CloudFront distribution:", error);
    throw new Error(
      `Failed to create/update CloudFront distribution: ${
        (error as Error).message
      }`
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
      (oac) => oac.Name === "68c94fe3213ba066f376d38d-oai"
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

function looksLikeDistributionId(input: string) {
  return /^E[A-Z0-9]{13,}$/.test(input);
}

function hostnameFrom(input: string): string {
  try {
    // If it’s a URL, extract hostname; else return input
    const u = new URL(input);
    return u.hostname;
  } catch {
    return input.trim();
  }
}

async function resolveDistributionId(input: string): Promise<string> {
  if (looksLikeDistributionId(input)) return input;

  const host = hostnameFrom(input).toLowerCase();

  // Paginate through distributions
  let marker: string | undefined = undefined;
  do {
    // FIX: Add proper type annotation for page
    const page: import("aws-sdk/clients/cloudfront").ListDistributionsResult =
      await cloudfrontClient.listDistributions({ Marker: marker }).promise();

    const items = page.DistributionList?.Items || [];
    for (const d of items) {
      const domain = d.DomainName?.toLowerCase();
      // FIX: Add proper type annotation for the callback parameter
      const aliases =
        d.Aliases?.Items?.map((a: string) => a.toLowerCase()) || [];

      if (domain === host || aliases.includes(host)) {
        return d.Id as string;
      }
    }
    marker = page.DistributionList?.NextMarker;
  } while (marker);

  throw new Error(`No distribution found for host: ${host}`);
}

export const invalidateCloudFrontCache = async (
  identifierOrUrl: string
): Promise<void> => {
  try {
    const distributionId = await resolveDistributionId(identifierOrUrl);

    console.log(
      `Initiating CloudFront cache invalidation for distribution ${distributionId}`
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
      `CloudFront cache invalidation completed successfully. Invalidation ID: ${invalidationResponse.Invalidation?.Id}`
    );
  } catch (error) {
    console.error(`Error in initiating CloudFront cache invalidation:`, error);
    throw new Error(
      `Error in initiating CloudFront cache invalidation: ${
        (error as Error).message
      }`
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
  opts: {
    totalTimeoutMs?: number;
    intervalMs?: number;
    perCheckTimeoutMs?: number;
  } = {}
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
/* ---------- Build Error Capture ---------- */
function captureBuildErrors(outputDir: string, projectId: string): string {
  if (isCancelled(projectId)) {
    throw new Error("GENERATION_CANCELLED");
  }

  try {
    const buildLog = execSync("npm run build 2>&1", {
      cwd: outputDir,
      encoding: "utf-8",
    });

    // Check if build failed
    if (
      buildLog.includes("error") ||
      buildLog.includes("Error") ||
      buildLog.includes("failed") ||
      buildLog.includes("Failed")
    ) {
      return buildLog;
    }
    return "";
  } catch (error: any) {
    return (
      error.stdout?.toString() || error.stderr?.toString() || error.message
    );
  }
}

/* ---------- Cleanup Helper ---------- */
const cleanupGeneratedFolder = (projectId: string) => {
  const outputDir = path.join("generated", projectId);
  try {
    if (fs.existsSync(outputDir)) {
      fs.rmSync(outputDir, { recursive: true, force: true });
      console.log(`Cleaned up generated folder for projectId: ${projectId}`);
    }
  } catch (error) {
    console.error(
      `Error cleaning up generated folder for ${projectId}:`,
      error
    );
  }
};

/* ---------- Main generator (NDJSON progress) ---------- */
export async function* generateFullProjectStream(
  userId: string,
  prompt: string,
  projectId: string,
  previousMessages: Message[],
  sitemap: string,
  projectData: Object,
  maxRetries = Number(process.env.GENERATOR_MAX_RETRIES || 10)
): AsyncGenerator<string> {
  console.log("🆕 generateFullProjectStream: projectId:", projectId);

  let inputTokens = 0;
  let outputTokens = 0;

  const outputDir = path.join("generated", projectId);

  clearCancellation(projectId);

  try {
    console.log(`Saving user message at start of generation...`);
    const userMessage: ChatMessage = {
      role: "user",
      content: prompt,
    };
    await saveChatMessage(projectId, userMessage, "", [], []);
    console.log(`User message saved successfully at start`);
  } catch (saveError) {
    console.error("Error saving user message at start:", saveError);
  }

  const checkCancellation = () => {
    if (isCancelled(projectId)) {
      console.log(`Cancellation detected for project: ${projectId}`);
      throw new Error("GENERATION_CANCELLED");
    }
  };

  const attemptOnce = async function* (
    attempt: number,
    buildErrors: string[] = [],
    npmErrors: string[] = []
  ): AsyncGenerator<string> {
    const wantsUpdate = previousMessages.length > 0;

    // Ensure folder exists
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

    // On attempt 2+, check if we have existing generated code to work with
    const hasExistingCode =
      attempt > 1 &&
      fs.existsSync(outputDir) &&
      fs.readdirSync(outputDir).length > 0;

    // Rehydrate baseline from previous messages if the folder is empty
    const isEmpty = fs.readdirSync(outputDir).length === 0;
    if (wantsUpdate && isEmpty) {
      for (const msg of previousMessages) {
        if (!msg.content?.includes("// 📄")) continue;
        const re = /\/\/\s📄\s([^\n]+)\n([\s\S]*?)(?=\/\/\s📄\s[^\n]+\n|$)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(msg.content)) !== null) {
          let rel = m[1]?.trim() || "";
          const content = (m[2] ?? "").replace(/\s+$/, "");
          if (!rel) continue;

          // Map public/index.html → index.html in root
          if (rel === "public/index.html") rel = "index.html";
          if (rel.endsWith("/public/index.html"))
            rel = rel.replace(/\/public\/index\.html$/, "/index.html");

          const full = path.join(outputDir, rel);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, content);
        }
      }
    }

    // If user asked for update but we still have no baseline, bail with a warning
    const hasBaseline =
      fs.existsSync(outputDir) && fs.readdirSync(outputDir).length > 0;
    if (wantsUpdate && !hasBaseline) {
      yield JSON.stringify({
        status: "warning",
        message:
          "No existing site found. Please generate the full project once before requesting updates.",
      });
      yield JSON.stringify({
        status: "error",
        message: "Missing baseline; cannot update.",
      });
      return;
    }

    let fullPrompt = `${basePrompt}\n\n## USER REQUEST:\n${prompt}`;
    if (projectData) {
      fullPrompt += `\n\n## PROJECT DATA:\n${JSON.stringify(projectData)}`;
    }
    if (sitemap) {
      fullPrompt += `\n\n## SITEMAP:\n${sitemap}`;
    }

    // On attempt 2+, include the existing code context
    if (hasExistingCode) {
      fullPrompt += `\n\n## EXISTING GENERATED CODE:\nI already have the following code structure. Please fix the errors while preserving as much of the working code as possible.`;

      // Add a summary of existing files
      const files = getAllFiles(outputDir);
      fullPrompt += `\n\nExisting files: ${files
        .map((f) => path.relative(outputDir, f))
        .join(", ")}`;
    }

    // Add npm errors to prompt
    if (npmErrors.length > 0) {
      fullPrompt += `\n\n## PLEASE FIX PREVIOUS NPM INSTALLATION ERRORS:\n${npmErrors.join(
        "\n\n"
      )}`;
    }
    console.log("npmErrors:", npmErrors);

    // Add build errors to prompt
    if (buildErrors.length > 0) {
      fullPrompt += `\n\n## PLEASE FIX PREVIOUS BUILD ERRORS:\n${buildErrors.join(
        "\n\n"
      )}`;
    }
    console.log("buildErrors:", buildErrors);

    let contextPrompt = "## CHAT HISTORY CONTEXT:\n";
    (previousMessages || []).forEach((m) => {
      contextPrompt += `${m.role.toUpperCase()}: ${m.content}\n\n`;
    });
    contextPrompt += `\n## CURRENT GENERATION TASK:\n${fullPrompt}`;

    yield JSON.stringify({
      status: "started",
      message: `Starting project generation (attempt ${attempt})...`,
    });

    checkCancellation();

    // ----- model selection -----
    let streamBundle: {
      iter: AsyncGenerator<StreamChunk, any, any>;
      stop: () => void;
    } | null = null;
    for (const m of candidateModels) {
      try {
        // console.log("Attempting to stream with contextPrompt:", contextPrompt);
        inputTokens = estimateTokens(contextPrompt);
        const picked = await startStreamWith(m, contextPrompt);
        streamBundle = { iter: picked.iter, stop: picked.stop };
        yield JSON.stringify({ status: "model_selected", model: m });
        break;
      } catch (e: any) {
        yield JSON.stringify({
          status: "warning",
          message: `Skipping ${m}: ${e?.message || "stream failed"}`,
        });
      }
    }

    if (!streamBundle) {
      yield JSON.stringify({
        status: "error",
        message: "No available streaming model.",
      });
      return;
    }

    activeStreams.set(projectId, streamBundle.stop);

    // ----- parser state -----
    const DELIM = "// 📄 ";
    const GUARD = Math.max(16, DELIM.length);
    let buffer = "";
    let lastDelta = "";

    let activeFilePath: string | null = null;
    let activeStream: fs.WriteStream | null = null;
    let activeBytes = 0;
    let activeIsUpdate = false;
    let completeProjectContent = "";

    const fileSummaries: { file: string; diff: "Generated" | "Edited" }[] = [];
    const closedFiles = new Set<string>();
    let _notesStream: fs.WriteStream | null = null;

    const writeChunkLocal = (stream: fs.WriteStream, data: string | Buffer) =>
      new Promise<void>((resolve) => {
        if (data && !stream.write(data)) stream.once("drain", resolve);
        else resolve();
      });

    const getNotesStream = (): fs.WriteStream => {
      if (_notesStream) return _notesStream;
      const notesPath = path.join(outputDir, "docs/NOTES.md");
      fs.mkdirSync(path.dirname(notesPath), { recursive: true });
      _notesStream = fs.createWriteStream(notesPath, { flags: "a" });
      return _notesStream;
    };

    const mapPath = (rel: string): string => {
      if (rel === "public/index.html") return "index.html";
      if (rel.endsWith("/public/index.html"))
        return rel.replace(/\/public\/index\.html$/, "/index.html");
      return rel;
    };

    const closeActiveIfReal = async (): Promise<{
      path: string;
      bytes: number;
      isUpdate: boolean;
    } | null> => {
      const closed = activeFilePath;
      const bytes = activeBytes;
      const wasUpdate = activeIsUpdate;

      if (activeStream && activeStream !== _notesStream) {
        await new Promise<void>((resolve) =>
          activeStream!.end(() => resolve())
        );
        if (activeFilePath) closedFiles.add(activeFilePath);

        // SIMPLE CONSOLE LOG FOR FILE ACTIVITY
        if (activeFilePath && activeFilePath !== "docs/NOTES.md") {
          console.log(
            `📁 projectId: ${projectId} | File ${
              wasUpdate ? "UPDATED" : "CREATED"
            }: ${activeFilePath} (${bytes} bytes)`
          );
        }
      }

      activeStream = null;
      activeFilePath = null;
      activeBytes = 0;
      activeIsUpdate = false;

      if (closed) {
        fileSummaries.push({
          file: closed.replace("/src",""),
          diff: wasUpdate ? "Edited" : "Generated",
        });
      }

      return closed ? { path: closed.replace("/src",""), bytes, isUpdate: wasUpdate } : null;
    };

    let sawSentinel = false;

    for await (const chunk of streamBundle.iter) {
      let delta = chunk?.choices?.[0]?.delta?.content ?? "";
      delta = sanitizeModelChunk(delta);

      if (!delta) {
        continue;
      }

      outputTokens += estimateTokens(delta);
      checkCancellation();

      if (delta.includes("<end_of_rules_sentinel")) {
        sawSentinel = true;
      }

      lastDelta = delta;
      completeProjectContent += delta;

      // overlap-safe append
      {
        const prev = buffer;
        const look = Math.min(prev.length, delta.length, 2000);
        let appended = delta;
        for (let i = look; i > 0; i--) {
          if (prev.slice(-i) === delta.slice(0, i)) {
            appended = delta.slice(i);
            break;
          }
        }
        buffer += appended;
      }

      // parse/write
      while (true) {
        if (!activeStream) {
          const headerIdx = buffer.indexOf(DELIM);
          if (headerIdx === -1) {
            if (buffer.length > 8192) {
              const ns = getNotesStream();
              const toWrite = buffer.slice(0, buffer.length - GUARD);
              if (toWrite) await writeChunkLocal(ns, toWrite);
              buffer = buffer.slice(buffer.length - GUARD);
            }
            break;
          }
          if (headerIdx > 0) {
            const pre = buffer.slice(0, headerIdx);
            if (pre.trim()) await writeChunkLocal(getNotesStream(), pre);
            buffer = buffer.slice(headerIdx);
          }
          const nl = buffer.indexOf("\n");
          if (nl === -1) break;

          const rawPath = buffer.slice(DELIM.length, nl).trim();
          const filePathRel = mapPath(rawPath);
          buffer = buffer.slice(nl + 1);

          if (
            !filePathRel ||
            filePathRel.startsWith("Note") ||
            filePathRel.startsWith("<end_of_rules_sentinel") ||
            filePathRel.startsWith("```")
          ) {
            activeStream = getNotesStream();
            activeFilePath = "docs/NOTES.md";
            activeBytes = 0;
            activeIsUpdate = false;
            continue;
          }

          // 🔁 If the file was already closed once, RESUME (append) instead of skipping
          if (closedFiles.has(filePathRel)) {
            const fullResume = path.join(outputDir, filePathRel);
            fs.mkdirSync(path.dirname(fullResume), { recursive: true });
            activeStream = fs.createWriteStream(fullResume, {
              flags: "a",
              encoding: "utf8",
            });
            activeFilePath = filePathRel;
            activeBytes = 0;
            activeIsUpdate = true;

            console.log(
              `📁 projectId: ${projectId} | File RESUMED/UPDATED: ${filePathRel}`
            );

            yield JSON.stringify({ status: "file_resumed", file: filePathRel });
            continue;
          }

          const full = path.join(outputDir, filePathRel);
          const existedBefore = fs.existsSync(full);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          activeStream = fs.createWriteStream(full, {
            flags: "w",
            encoding: "utf8",
          });
          activeFilePath = filePathRel;
          activeBytes = 0;
          activeIsUpdate = existedBefore;

          // 🔔 Start event with isUpdate
          yield JSON.stringify({
            status: "file_started",
            file: filePathRel.replace("src/",""),
            isUpdate: existedBefore,
          });
          continue;
        }

        const nextHeaderIdx = buffer.indexOf(DELIM);
        if (nextHeaderIdx === -1) {
          const safeLen = Math.max(0, buffer.length - GUARD);
          const toWrite = buffer.slice(0, safeLen);
          if (toWrite) {
            await writeChunkLocal(activeStream, toWrite);
            activeBytes += Buffer.byteLength(toWrite, "utf8");
          }
          buffer = buffer.slice(safeLen);
          break;
        } else {
          const toWrite = buffer.slice(0, nextHeaderIdx);
          if (toWrite) {
            await writeChunkLocal(activeStream, toWrite);
            activeBytes += Buffer.byteLength(toWrite, "utf8");
          }
          buffer = buffer.slice(nextHeaderIdx);
          const closed = await closeActiveIfReal();
          if (closed) {
            try {
              await postprocessFile(path.join(outputDir, closed.path));
            } catch (error) {
              console.error("Error:", error);
            }

            yield JSON.stringify({
              status: "file_completed",
              file: closed.path.replace("src/",""),
              bytes: closed.bytes,
              isUpdate: closed.isUpdate,
            });

            // ✅ EARLY STOP: all required files present
            if (validateCompleteGeneration(outputDir)) {
              /* do not hard-stop; wait for stream end */
            }
          }
        }
      }

      // If sentinel hit or stream stopped, break outer read loop
      if (sawSentinel) break;
    }

    console.log(
      "generateFullProjectStream: Tokens used:",
      inputTokens + outputTokens
    );
    await deductTokens(userId, inputTokens + outputTokens);

    if (isCancelled(projectId)) {
      console.log(`Generation was cancelled, cleaned up`);

      // Clean up generated folder
      if (fs.existsSync(outputDir)) {
        fs.rmSync(outputDir, { recursive: true, force: true });
      }

      // Save cancellation message
      const cancelledMsg: ChatMessage = {
        role: "assistant",
        content: "Generation was cancelled by user.",
      };
      await saveChatMessage(projectId, cancelledMsg, "", [], []);

      // Send cancellation event
      yield JSON.stringify({
        status: "cancelled",
        message: "Generation cancelled by user",
      });

      return; // Exit early
    }

    // flush end (ensure consistent final state)
    if (activeStream) {
      if (buffer) {
        await writeChunkLocal(activeStream, buffer);
        activeBytes += Buffer.byteLength(buffer, "utf8");
        buffer = "";
      }
      const closed = await closeActiveIfReal();
      if (closed) {
        yield JSON.stringify({
          status: "file_completed",
          file: closed.path.replace("src/",""),
          bytes: closed.bytes,
          isUpdate: closed.isUpdate,
        });
      }
    } else if (buffer.trim()) {
      await writeChunkLocal(getNotesStream(), buffer);
      buffer = "";
    }

    if (_notesStream) {
      await new Promise<void>((resolve) => _notesStream!.end(() => resolve()));
    }

    // Move public/index.html -> index.html if needed
    const rootIndex = path.join(outputDir, "index.html");
    const publicIndex = path.join(outputDir, "public", "index.html");
    if (!fs.existsSync(rootIndex) && fs.existsSync(publicIndex)) {
      fs.mkdirSync(path.dirname(rootIndex), { recursive: true });
      fs.renameSync(publicIndex, rootIndex);
    }

    // Build + deploy
    if (!validateCompleteGeneration(outputDir)) {
      yield JSON.stringify({
        status: "warning",
        message: "Validation incomplete; attempting build.",
      });
    }

    yield JSON.stringify({
      status: "dependencies_install_start",
      message: "Installing dependencies (npm install)…",
    });

    checkCancellation();

    try {
      const npmError = installDependencies(outputDir, projectId);
      if (npmError) {
        throw new Error(npmError);
      }

      yield JSON.stringify({
        status: "dependencies_install_complete",
        message: "Dependencies installed.",
      });
    } catch (e: any) {
      const errorMessage = e?.message || e;

      yield JSON.stringify({
        status: "npm_install_error",
        message: "NPM installation failed, we are retrying...",
        fullError: errorMessage,
      });

      console.log(`NPM install failed with errors: ${errorMessage}`);
      throw new Error(`NPM install failed with errors: ${errorMessage}`);
    }

    yield JSON.stringify({
      status: "build_start",
      message: "Running vite build...",
    });

    checkCancellation();

    // Capture build errors for learning
    const buildError = captureBuildErrors(outputDir, projectId);
    if (buildError) {
      yield JSON.stringify({
        status: "build_error",
        message: "Build failed, we are retrying...",
        fullError: buildError,
      });
      throw new Error(`Build failed with errors: ${buildError}`);
    }

    yield JSON.stringify({
      status: "build_complete",
      message: "Build finished successfully.",
    });

    yield JSON.stringify({
      status: "deploying",
      message: "Deploying to S3 static hosting…",
    });

    checkCancellation();

    // Upload + emit URL
    const DIST_FOLDER_PATH = path.join(outputDir, "dist");
    const bucketName: string = process.env.S3_TEMP_BUCKET_NAME || "";
    try {
      try {
        await s3Client.send(new HeadBucketCommand({ Bucket: bucketName }));
        console.log(`S3 bucket ${bucketName} already exists.`);
      } catch (error: any) {
        if (error.name === "NotFound" || error.name === "Forbidden") {
          console.log(`S3 bucket ${bucketName} does not exist. Creating...`);
          await s3Client.send(new CreateBucketCommand({ Bucket: bucketName }));
          console.log(`S3 bucket ${bucketName} created.`);
        } else {
          throw error;
        }
      }
      await updateS3BucketPolicy(bucketName);
      await setS3LifecyclePolicy(bucketName);
      await setS3WebsiteConfiguration(bucketName);
      await uploadDirectoryToS3(DIST_FOLDER_PATH, bucketName, projectId);

      const s3Url = `http://${bucketName}.s3-website.${process.env.AWS_REGION}.amazonaws.com/${projectId}/`;

      const oai = await getOrCreateGlobalOAC();
      const cloudfrontUrl = await createCloudFrontDistribution(
        bucketName,
        projectId,
        oai.id
      );
      console.log("generateFullProjectStream: CloudFront URL:", cloudfrontUrl);
      await invalidateCloudFrontCache(cloudfrontUrl.split("/").pop() || "");

      console.log(
        `generateFullProjectStream: projectId: ${projectId} | cloudfrontUrl: ${cloudfrontUrl}`
      );

      await ProjectModel.findByIdAndUpdate(projectId, {
        s3Url: s3Url,
        cloudfrontUrl: `https://${cloudfrontUrl}`,
      });

      // Emit s3Url to frontend
      // emitS3Url(projectId, s3Url);
      // BEFORE (returns a Promise you logged as <pending>)
      // AFTER (await it)
      await waitForCloudFront(projectId, `https://${cloudfrontUrl}`, {
        totalTimeoutMs: 300_000, // overall max wait ~300s
        intervalMs: 6_000, // poll every 6s
        perCheckTimeoutMs: 4_000, // each probe has its own timeout
      });

      yield JSON.stringify({
        status: "deploying_done",
        message: "Deployment to S3 and CloudFront is completed",
        url: `https://${cloudfrontUrl}`,
      });

      // yield JSON.stringify({
      //   status: "cloudfront_done",
      //   content: `https://${cloudfrontUrl}`,
      // });

      const userMsg: ChatMessage = { role: "user", content: prompt };
      const assistantMsg: ChatMessage = {
        role: "assistant",
        content: `
          Your website is ready!
          <div class="preview-container">
            <p>
              <a href="https://${cloudfrontUrl}" target="_blank" rel="noopener noreferrer" class="preview-link">
                Open Preview
              </a>
            </p>
          </div>
        `,
      };
      yield JSON.stringify({
        status: "complete",
        s3Url,
        cloudfrontUrl: `https://${cloudfrontUrl}`,
      });
      await saveChatMessage(projectId, userMsg, completeProjectContent, [], []);
      await saveChatMessage(
        projectId,
        assistantMsg,
        completeProjectContent,
        [],
        fileSummaries
      );
      yield JSON.stringify({
        status: "github_push_start",
        message: "Pushing generated project to GitHub…",
      });
      await pushProjectToGithub(projectId);
      yield JSON.stringify({
        status: "github_push_complete",
        message: "GitHub push finished.",
      });

      // Clean up generated/{projectId} after success
      fs.rmSync(outputDir, { recursive: true, force: true });
    } catch (error: any) {
      yield JSON.stringify({
        status: "error",
        message: `Deployment failed: ${error?.message || error}`,
      });
      return;
    }

    yield JSON.stringify({ status: "done" });
  };

  // ---------- Retry Orchestration ----------
  const buildErrors: string[] = [];
  const npmErrors: string[] = [];

  try {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      console.log(`Generation attempt: ${attempt}`);

      // Only clean on first attempt, preserve on subsequent attempts
      if (attempt === 1) {
        console.log(
          `projectId: ${projectId} | generateFullProjectStream: Removing existing generated folder with attempt: ${attempt}`
        );
        fs.rmSync(outputDir, { recursive: true, force: true });
      }

      let sawError = false;
      let errorMessage = "";
      let buildError = "";
      let npmError = "";

      try {
        for await (const evt of attemptOnce(attempt, buildErrors, npmErrors)) {
          yield evt;

          try {
            const obj = JSON.parse(evt);
            if (obj?.status === "error") {
              sawError = true;
              errorMessage = obj.message || "Unknown error";
              break;
            }
            if (obj?.status === "build_error") {
              sawError = true;
              errorMessage = obj.message || "Build error";
              buildError = obj.fullError || "";
              if (buildError) {
                buildErrors.push(
                  `Attempt ${attempt} build error:\n${buildError}`
                );
              }
              break;
            }
            if (obj?.status === "npm_install_error") {
              sawError = true;
              errorMessage = obj.message || "NPM install error";
              npmError = obj.fullError || "";
              if (npmError) {
                npmErrors.push(
                  `Attempt ${attempt} npm install error:\n${npmError}`
                );
              }
              break;
            }
            if (obj?.status === "done") {
              return;
            }
          } catch {
            console.log("Non-JSON event:", evt);
          }
        }
      } catch (error) {
        sawError = true;
        errorMessage = (error as Error).message || "Unknown error occurred";
      }

      if (!sawError) {
        return;
      }

      if (attempt < maxRetries) {
        yield JSON.stringify({
          status: "retrying",
          attempt,
          nextAttempt: attempt + 1,
          message: `Attempt ${attempt} failed: ${errorMessage}. Retrying with error feedback.`,
          hasBuildErrors: buildErrors.length > 0,
          hasNpmErrors: npmErrors.length > 0,
        });

        // Add a small delay before retry
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      } else {
        // Clean up generated folder only on final failure
        cleanupGeneratedFolder(projectId);

        yield JSON.stringify({
          status: "error",
          message: `All ${maxRetries} attempts failed. Last error: ${errorMessage}. Generated folder has been cleaned up.`,
          cleanup: true,
        });
        return;
      }
    }
  } catch (error: any) {
    if (error.message === "GENERATION_CANCELLED") {
      console.log(
        `🗑️ Cleaning up after cancellation for project: ${projectId}`
      );

      // Clean up the generated folder
      if (fs.existsSync(outputDir)) {
        fs.rmSync(outputDir, { recursive: true, force: true });
        console.log(`✅ Folder cleaned up: ${outputDir}`);
      }

      try {
        console.log(`📝 Saving cancelled message...`);

        const cancelledMessage: ChatMessage = {
          role: "assistant",
          content: "Generation was cancelled by user.",
        };

        await saveChatMessage(projectId, cancelledMessage, "", [], []);
        console.log(`✅ Cancelled message saved`);
      } catch (saveError) {
        console.error("❌ Error saving cancelled message:", saveError);
      }

      // Send cancelled event to frontend
      yield JSON.stringify({
        status: "cancelled",
        message: "Generation cancelled by user",
      });

      return;
    }

    throw error;
  } finally {
    clearCancellation(projectId);
  }
}

/**
 * Recursively get all relevant project files (ignores node_modules, dist, etc.)
 * @param dir - Directory path
 * @returns Array of file paths
 */
function getAllFiles(dir: string): string[] {
  const files: string[] = [];

  if (!fs.existsSync(dir)) return files;

  const items = fs.readdirSync(dir);

  for (const item of items) {
    const fullPath = path.join(dir, item);
    const stats = fs.statSync(fullPath);

    // Skip unwanted directories
    if (stats.isDirectory()) {
      if (["node_modules", "dist", ".git", ".vite"].includes(item)) {
        continue;
      }
      files.push(...getAllFiles(fullPath));
    }
    // Only include project-relevant files
    else if (stats.isFile()) {
      if (
        fullPath.endsWith(".js") ||
        fullPath.endsWith(".jsx") ||
        fullPath.endsWith(".css") ||
        fullPath.endsWith(".json") ||
        fullPath.endsWith(".html") ||
        fullPath.endsWith(".md")
      ) {
        const content = fs.readFileSync(fullPath, "utf-8");
        files.push(`// 📄 ${path.relative(dir, fullPath)}\n${content}`);
      }
    }
  }

  return files;
}
