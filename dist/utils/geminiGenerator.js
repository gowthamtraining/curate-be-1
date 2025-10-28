"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateFullProjectStream = exports.waitForCloudFront = exports.isCloudFrontDeployed = exports.runExclusive = void 0;
// geminiGenerator.ts
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const child_process_1 = require("child_process");
const dotenv_1 = require("dotenv");
const aws_sdk_1 = __importDefault(require("aws-sdk"));
const client_s3_1 = require("@aws-sdk/client-s3");
const lib_storage_1 = require("@aws-sdk/lib-storage");
const mime_types_1 = __importDefault(require("mime-types"));
const basePrompt_1 = require("./basePrompt");
const socketService_1 = require("./socketService");
const chatUtils_1 = require("./chatUtils");
const deployment_controller_1 = require("../controllers/deployment.controller");
const project_model_1 = require("../models/project.model");
(0, dotenv_1.config)();
/* ---------- Constants ---------- */
const API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const fetchFn = globalThis.fetch;
const candidateModels = [
    process.env.GEMINI_MODEL || "gemini-live-2.5-flash-preview",
    "gemini-2.0-flash-preview",
    "gemini-2.5-pro-flash-preview", // SSE fallback
];
/* ---------- Single-flight lock ---------- */
const projectLocks = new Map();
async function runExclusive(projectId, job) {
    if (projectLocks.has(projectId))
        throw new Error(`Generation already running for projectId=${projectId}`);
    const p = (async () => {
        try {
            return await job();
        }
        finally {
            projectLocks.delete(projectId);
        }
    })();
    projectLocks.set(projectId, p);
    return p;
}
exports.runExclusive = runExclusive;
/* ---------- Utils ---------- */
function killPortProcess(port) {
    try {
        const pid = (0, child_process_1.execSync)(`lsof -ti:${port}`).toString().trim();
        if (pid)
            (0, child_process_1.execSync)(`kill -9 ${pid}`);
    }
    catch (error) {
        console.error("Error: killPortProcess:", error);
    }
}
/* ---------- S3 ---------- */
const s3Client = new client_s3_1.S3Client({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
    },
});
const cloudfrontClient = new aws_sdk_1.default.CloudFront({
    region: process.env.AWS_REGION || "us-east-1",
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
    },
});
// --- Helper Functions ---
const uploadDirectoryToS3 = async (localPath, bucketName, s3Prefix) => {
    console.log(`Uploading directory ${localPath} to S3 bucket ${bucketName} with prefix ${s3Prefix}`);
    const items = fs_1.default.readdirSync(localPath);
    for (const item of items) {
        const fullPath = path_1.default.join(localPath, item);
        const key = path_1.default.join(s3Prefix, item).replace(/\\/g, "/");
        if (fs_1.default.statSync(fullPath).isDirectory()) {
            await uploadDirectoryToS3(fullPath, bucketName, `${key}/`);
        }
        else {
            const fileContent = fs_1.default.readFileSync(fullPath);
            const contentType = mime_types_1.default.lookup(item) || "application/octet-stream";
            const cacheControl = "public, max-age=2592000, must-revalidate";
            await new lib_storage_1.Upload({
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
const updateS3BucketPolicy = async (bucketName) => {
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
        console.log(`Updating S3 bucket policy for ${bucketName} to allow public read access...`);
        await s3Client.send(new client_s3_1.PutBucketPolicyCommand({
            Bucket: bucketName,
            Policy: JSON.stringify(bucketPolicy),
        }));
        console.log(`S3 bucket policy for ${bucketName} updated successfully.`);
    }
    catch (error) {
        console.error(`Error updating S3 bucket policy for ${bucketName}:`, error);
        throw new Error(`Failed to update S3 bucket policy: ${error.message}`);
    }
};
const setS3WebsiteConfiguration = async (bucketName) => {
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
        await s3Client.send(new client_s3_1.PutBucketWebsiteCommand(websiteConfiguration));
        console.log(`S3 website configuration for ${bucketName} set successfully.`);
    }
    catch (error) {
        console.error(`Error setting S3 website configuration for ${bucketName}:`, error);
        throw new Error(`Failed to set S3 website configuration: ${error.message}`);
    }
};
const setS3LifecyclePolicy = async (bucketName) => {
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
        console.log(`Setting S3 lifecycle policy for ${bucketName} (30-day expiration)...`);
        await s3Client.send(new client_s3_1.PutBucketLifecycleConfigurationCommand({
            Bucket: bucketName,
            LifecycleConfiguration: lifecycleConfiguration,
        }));
        console.log(`S3 lifecycle policy for ${bucketName} set to expire objects after 30 days.`);
    }
    catch (error) {
        console.warn(`Warning: Could not set S3 lifecycle rule for ${bucketName}. Manual cleanup might be required: ${error.message}`);
    }
};
/* ---------- Validation ---------- */
function validateDataJsContent(content) {
    try {
        const trimmed = content.trim();
        const hasPageData = /(const|export const)\s+pageData\s*=\s*\{/.test(content);
        const hasCollectionItems = /(const|export const)\s+collectionItems\s*=\s*\[/.test(content);
        const hasExport = /export\s*\{[^}]*pageData[^}]*\}/.test(content) ||
            /export\s*\{[^}]*collectionItems[^}]*\}/.test(content);
        const hasPlaceholder = /(skeletal structure|needs to be fleshed out|placeholders|to be implemented|TODO|FIXME)/i.test(content);
        return (hasPageData &&
            hasCollectionItems &&
            hasExport &&
            trimmed.length > 500 &&
            !hasPlaceholder);
    }
    catch {
        return false;
    }
}
function validatePackageJsonContent(content) {
    try {
        const pkg = JSON.parse(content);
        const scriptsOk = pkg?.scripts?.build && pkg?.scripts?.dev && pkg?.scripts?.preview;
        const has = (n) => pkg.dependencies?.[n] || pkg.devDependencies?.[n];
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
    }
    catch {
        return false;
    }
}
function validateFileContent(filePath, content) {
    const ext = path_1.default.extname(filePath);
    switch (ext) {
        case ".js":
        case ".jsx":
            return !/(skeletal structure|needs to be fleshed out|placeholders|to be implemented|TODO|FIXME)/i.test(content);
        case ".json":
            try {
                JSON.parse(content);
                return true;
            }
            catch {
                return false;
            }
        case ".css":
            return /@tailwind\s+base|@tailwind\s+components|@tailwind\s+utilities/.test(content);
        default:
            return content.length > 50;
    }
}
function validateCompleteGeneration(outputDir) {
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
    const allFilesExist = required.every((f) => fs_1.default.existsSync(path_1.default.join(outputDir, f)));
    if (!allFilesExist)
        return false;
    try {
        const pkgValid = validatePackageJsonContent(fs_1.default.readFileSync(path_1.default.join(outputDir, "package.json"), "utf8"));
        const dataValid = validateDataJsContent(fs_1.default.readFileSync(path_1.default.join(outputDir, "src/data/data.js"), "utf8"));
        const othersValid = required
            .filter((f) => f !== "package.json" && f !== "src/data/data.js")
            .every((f) => {
            try {
                return validateFileContent(f, fs_1.default.readFileSync(path_1.default.join(outputDir, f), "utf8"));
            }
            catch {
                return false;
            }
        });
        return pkgValid && dataValid && othersValid;
    }
    catch {
        return false;
    }
}
/* ---------- Delta scrubber (hardened) ---------- */
function sanitizeModelChunk(raw) {
    if (!raw)
        return raw;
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
async function postprocessFile(fullPath) {
    try {
        const txt = fs_1.default.readFileSync(fullPath, "utf8");
        const fixed = sanitizeModelChunk(txt);
        if (fixed !== txt)
            fs_1.default.writeFileSync(fullPath, fixed, "utf8");
    }
    catch (error) {
        console.error("Error:", error);
    }
}
/* ---------- WS/SSE adapter (cancellable) ---------- */
function rawToString(raw) {
    if (typeof raw === "string")
        return raw;
    if (raw instanceof Buffer)
        return raw.toString("utf8");
    if (raw instanceof ArrayBuffer)
        return Buffer.from(raw).toString("utf8");
    if (Array.isArray(raw))
        return Buffer.concat(raw).toString("utf8");
    if (raw && typeof raw.toString === "function")
        return raw.toString();
    return "";
}
async function startStreamWith(modelName, contextPrompt) {
    if (!GEMINI_API_KEY)
        throw new Error("Missing GEMINI_API_KEY");
    const wantsLive = /live/i.test(modelName) || /-live-/.test(modelName);
    if (wantsLive) {
        const { default: WebSocket } = await Promise.resolve().then(() => __importStar(require("ws")));
        const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
        const ws = new WebSocket(url);
        let stopped = false;
        await new Promise((resolve, reject) => {
            // Keepalive ping to prevent idle disconnects
            let _ka = null;
            ws.once("open", () => {
                try {
                    _ka = setInterval(() => { try {
                        if (ws.readyState === ws.OPEN)
                            ws.ping?.();
                    }
                    catch { } }, 20000);
                }
                catch { }
            });
            ws.once("close", () => { if (_ka)
                clearInterval(_ka); });
            ws.once("error", () => { if (_ka)
                clearInterval(_ka); });
            ws.once("open", resolve);
            ws.once("error", reject);
        });
        ws.send(JSON.stringify({
            setup: {
                model: `models/${modelName}`,
                generationConfig: { responseModalities: ["TEXT"] },
            },
        }));
        await new Promise((resolve) => {
            const handler = (raw) => {
                try {
                    const evt = JSON.parse(rawToString(raw));
                    if (evt?.setupComplete) {
                        ws.off("message", handler);
                        resolve();
                    }
                }
                catch (error) {
                    console.error("Error:", error);
                }
            };
            ws.on("message", handler);
        });
        ws.send(JSON.stringify({
            clientContent: {
                turns: [{ role: "user", parts: [{ text: contextPrompt }] }],
                turnComplete: true,
            },
        }));
        const queue = [];
        let done = false;
        ws.on("message", (raw) => {
            if (stopped)
                return;
            try {
                const msg = JSON.parse(rawToString(raw));
                const sc = msg?.serverContent;
                if (sc?.modelTurn?.parts?.length) {
                    for (const p of sc.modelTurn.parts) {
                        if (typeof p.text === "string" && p.text.length)
                            queue.push(p.text);
                    }
                }
                if (sc?.turnComplete)
                    done = true;
            }
            catch (error) {
                console.error("Error:", error);
            }
        });
        async function* gen() {
            while (!done || queue.length) {
                if (stopped)
                    break;
                if (!queue.length) {
                    await new Promise((r) => setTimeout(r, 10));
                    continue;
                }
                const t = queue.shift();
                const choices = [{ delta: { content: t } }];
                yield { choices };
            }
            try {
                ws.close();
            }
            catch (error) {
                console.error("Error:", error);
            }
        }
        return {
            iter: gen(),
            stop: () => {
                stopped = true;
                try {
                    ws.close();
                }
                catch (error) {
                    console.error("Error:", error);
                }
            },
        };
    }
    // SSE fallback
    const controller = new AbortController();
    const signal = controller.signal;
    const resp = await fetchFn(`${API_ROOT}/models/${encodeURIComponent(modelName)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(GEMINI_API_KEY)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: contextPrompt }] }],
            generationConfig: {},
        }),
        signal,
    });
    if (!resp || !resp.ok || !resp.body)
        throw new Error(`SSE request failed: ${resp?.status} ${resp?.statusText}`);
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    async function* gen() {
        let buf = "";
        while (true) {
            const { value, done } = await reader
                .read()
                .catch(() => ({ value: undefined, done: true }));
            if (done)
                break;
            buf += decoder.decode(value, { stream: true });
            let idx;
            while ((idx = buf.indexOf("\n")) !== -1) {
                const line = buf.slice(0, idx).trim();
                buf = buf.slice(idx + 1);
                if (!line || line.startsWith(":") || !line.startsWith("data:"))
                    continue;
                const payload = line.slice(5).trim();
                if (payload === "[DONE]")
                    return;
                try {
                    const evt = JSON.parse(payload);
                    const parts = evt?.candidates?.[0]?.content?.parts ?? [];
                    for (const p of parts) {
                        if (typeof p.text === "string" && p.text.length) {
                            const choices = [
                                { delta: { content: p.text } },
                            ];
                            yield { choices };
                        }
                    }
                }
                catch (error) {
                    console.error("Error:", error);
                }
            }
        }
        try {
            await reader.cancel();
        }
        catch (error) {
            console.error("Error:", error);
        }
    }
    return {
        iter: gen(),
        stop: () => {
            try {
                controller.abort();
            }
            catch (error) {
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
function hasDep(nodeModulesPath, dep) {
    try {
        return fs_1.default.existsSync(path_1.default.join(nodeModulesPath, dep));
    }
    catch {
        return false;
    }
}
function ensurePackages(outputDir, pkgs, isDev = false) {
    const flag = isDev ? "-D" : "";
    const toInstall = [];
    const nodeModulesPath = path_1.default.join(outputDir, "node_modules");
    for (const p of pkgs)
        if (!hasDep(nodeModulesPath, p))
            toInstall.push(p);
    if (toInstall.length === 0)
        return;
    (0, child_process_1.execSync)(`npm i ${flag} ${toInstall.join(" ")} --force --legacy-peer-deps`, {
        cwd: outputDir,
        stdio: "inherit",
        env: { ...process.env, NODE_ENV: "development" },
    });
}
function captureNpmInstallErrors(outputDir) {
    try {
        const npmCacheDir = path_1.default.join(outputDir, ".npm-cache");
        if (!fs_1.default.existsSync(npmCacheDir))
            fs_1.default.mkdirSync(npmCacheDir);
        const installLog = (0, child_process_1.execSync)("npm install --force --legacy-peer-deps 2>&1", {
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
        if (installLog.includes("error") ||
            installLog.includes("Error") ||
            installLog.includes("failed") ||
            installLog.includes("Failed") ||
            installLog.includes("ERR!")) {
            return installLog;
        }
        return "";
    }
    catch (error) {
        return (error.stdout?.toString() || error.stderr?.toString() || error.message);
    }
}
// Modify the installDependencies function to use the error capture
function installDependencies(outputDir) {
    const npmCacheDir = path_1.default.join(outputDir, ".npm-cache");
    if (!fs_1.default.existsSync(npmCacheDir))
        fs_1.default.mkdirSync(npmCacheDir);
    try {
        (0, child_process_1.execSync)("npm cache clean --force", { stdio: "inherit" });
    }
    catch (error) {
        console.error("Error: npm cache clean failed", error);
    }
    // Capture installation output for error detection
    const installError = captureNpmInstallErrors(outputDir);
    if (installError) {
        throw new Error(`npm install failed: ${installError}`);
    }
    ensurePackages(outputDir, REQUIRED_DEPS, false);
    ensurePackages(outputDir, REQUIRED_DEV_DEPS, true);
    const nodeModulesPath = path_1.default.join(outputDir, "node_modules");
    const essentials = [...REQUIRED_DEPS, ...REQUIRED_DEV_DEPS];
    const missing = essentials.filter((d) => !hasDep(nodeModulesPath, d));
    if (missing.length > 0) {
        throw new Error(`Missing dependencies after install: ${missing.join(", ")}`);
    }
    return ""; // Return empty string if no errors
}
//#region cloudfront
function normalizeS3Domain(domain) {
    const d = domain.trim().toLowerCase();
    // Handle both global and regional REST endpoints
    // e.g., my-bucket.s3.amazonaws.com OR my-bucket.s3.ap-south-1.amazonaws.com
    return d.replace(/^(.+)\.s3(-website)?\./, (_m, p1) => `${p1}.s3.`); // ensure not website
}
async function findDistributionByS3Origin(bucketName, projectId) {
    const wantedDomainA = normalizeS3Domain(`${bucketName}.s3.amazonaws.com`);
    const wantedDomainB = normalizeS3Domain(`${bucketName}.s3.${process.env.AWS_REGION || ''}.amazonaws.com`);
    const wantedPath = `/${projectId}`.replace(/\/+$/, ''); // strip trailing slash
    let marker = undefined;
    do {
        // FIX: Add proper type annotation for page
        const page = await cloudfrontClient.listDistributions({ Marker: marker }).promise();
        const items = page.DistributionList?.Items || [];
        for (const dist of items) {
            const origins = dist.Origins?.Items || [];
            for (const o of origins) {
                const originDomain = normalizeS3Domain(o.DomainName || '');
                const originPath = (o.OriginPath || '').replace(/\/+$/, '');
                const isSameBucket = originDomain === wantedDomainA ||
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
const createCloudFrontDistribution = async (bucketName, projectId, oaiId) => {
    const callerReference = `${projectId}-${Date.now()}`;
    const originId = `${bucketName}-origin`;
    const desiredDistributionConfig = {
        CallerReference: callerReference,
        Aliases: {
            Quantity: 0,
            Items: [],
        },
        DefaultRootObject: "index.html",
        Comment: `Distribution for ${projectId}`,
        Enabled: true,
        Origins: {
            Quantity: 1,
            Items: [
                {
                    Id: originId,
                    DomainName: `${bucketName}.s3.amazonaws.com`,
                    OriginPath: `/${projectId}`,
                    S3OriginConfig: {
                        OriginAccessIdentity: `origin-access-identity/cloudfront/${oaiId}`,
                    },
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
                { ErrorCode: 403, ResponsePagePath: "/index.html", ResponseCode: "200", ErrorCachingMinTTL: 0 },
                { ErrorCode: 404, ResponsePagePath: "/index.html", ResponseCode: "200", ErrorCachingMinTTL: 0 },
            ],
        },
    };
    try {
        console.log("Attempting to create/update CloudFront distribution...");
        // 1) STRICT RULE: If an existing distribution already uses this S3 origin + OriginPath,
        //    RETURN it (do not create a new distribution, do not change the URL).
        const boundDist = await findDistributionByS3Origin(bucketName, projectId);
        if (boundDist) {
            console.log(`Reusing existing distribution already bound to this S3 origin: ${boundDist.Id} (${boundDist.DomainName})`);
            return boundDist.DomainName || "";
        }
        // 2) Otherwise fall back to your previous logic: try update based on comment match; else create.
        const listDistResponse = await cloudfrontClient.listDistributions().promise();
        const existingDistribution = listDistResponse.DistributionList?.Items?.find(dist => dist.Comment?.includes(`Distribution for ${projectId}`));
        if (existingDistribution) {
            console.log(`Found existing distribution ${existingDistribution.Id}. Attempting to update.`);
            const getDistConfigResponse = await cloudfrontClient
                .getDistributionConfig({ Id: existingDistribution.Id })
                .promise();
            const currentConfigForUpdate = {
                ...getDistConfigResponse.DistributionConfig,
                DefaultRootObject: desiredDistributionConfig.DefaultRootObject,
                Comment: desiredDistributionConfig.Comment,
                Enabled: desiredDistributionConfig.Enabled,
                CustomErrorResponses: desiredDistributionConfig.CustomErrorResponses,
                PriceClass: desiredDistributionConfig.PriceClass,
                DefaultCacheBehavior: desiredDistributionConfig.DefaultCacheBehavior,
                Origins: desiredDistributionConfig.Origins,
            };
            const updateResponse = await cloudfrontClient.updateDistribution({
                DistributionConfig: currentConfigForUpdate,
                Id: existingDistribution.Id,
                IfMatch: getDistConfigResponse.ETag,
            }).promise();
            console.log(`Updated CloudFront distribution: ${updateResponse.Distribution?.DomainName}`);
            return updateResponse.Distribution?.DomainName || "";
        }
        else {
            const createResponse = await cloudfrontClient.createDistribution({
                DistributionConfig: desiredDistributionConfig
            }).promise();
            if (!createResponse.Distribution?.DomainName) {
                throw new Error("CloudFront distribution creation failed: No DomainName returned.");
            }
            console.log(`Created CloudFront distribution: ${createResponse.Distribution.DomainName}`);
            return createResponse.Distribution.DomainName;
        }
    }
    catch (error) {
        console.error("Error creating/updating CloudFront distribution:", error);
        throw new Error(`Failed to create/update CloudFront distribution: ${error.message}`);
    }
};
const createCloudFrontOAI = async (callerReference, comment) => {
    try {
        const listOAIResponse = await cloudfrontClient.listCloudFrontOriginAccessIdentities().promise();
        const existingOAI = listOAIResponse.CloudFrontOriginAccessIdentityList?.Items?.find(oai => oai.Comment === comment);
        if (existingOAI) {
            console.log(`Found existing OAI: ${existingOAI.Id}`);
            return { id: existingOAI.Id, s3CanonicalUserId: existingOAI.S3CanonicalUserId };
        }
        console.log(`Creating new CloudFront Origin Access Identity with caller reference: ${callerReference}`);
        const createOAIResponse = await cloudfrontClient.createCloudFrontOriginAccessIdentity({
            CloudFrontOriginAccessIdentityConfig: {
                CallerReference: callerReference,
                Comment: comment,
            },
        }).promise();
        if (!createOAIResponse.CloudFrontOriginAccessIdentity?.Id || !createOAIResponse.CloudFrontOriginAccessIdentity?.S3CanonicalUserId) {
            throw new Error("Failed to create OAI: Missing ID or Canonical User ID in response.");
        }
        const oaiId = createOAIResponse.CloudFrontOriginAccessIdentity.Id;
        const s3CanonicalUserId = createOAIResponse.CloudFrontOriginAccessIdentity.S3CanonicalUserId;
        console.log(`Created OAI with ID: ${oaiId}, Canonical User ID: ${s3CanonicalUserId}`);
        return { id: oaiId, s3CanonicalUserId: s3CanonicalUserId };
    }
    catch (error) {
        console.error("Error creating/getting CloudFront OAI:", error);
        throw new Error(`Failed to manage CloudFront OAI: ${error.message}`);
    }
};
function looksLikeDistributionId(input) {
    return /^E[A-Z0-9]{13,}$/.test(input);
}
function hostnameFrom(input) {
    try {
        // If it’s a URL, extract hostname; else return input
        const u = new URL(input);
        return u.hostname;
    }
    catch {
        return input.trim();
    }
}
async function resolveDistributionId(input) {
    if (looksLikeDistributionId(input))
        return input;
    const host = hostnameFrom(input).toLowerCase();
    // Paginate through distributions
    let marker = undefined;
    do {
        // FIX: Add proper type annotation for page
        const page = await cloudfrontClient.listDistributions({ Marker: marker }).promise();
        const items = page.DistributionList?.Items || [];
        for (const d of items) {
            const domain = d.DomainName?.toLowerCase();
            // FIX: Add proper type annotation for the callback parameter
            const aliases = d.Aliases?.Items?.map((a) => a.toLowerCase()) || [];
            if (domain === host || aliases.includes(host)) {
                return d.Id;
            }
        }
        marker = page.DistributionList?.NextMarker;
    } while (marker);
    throw new Error(`No distribution found for host: ${host}`);
}
const invalidateCloudFrontCache = async (identifierOrUrl) => {
    try {
        const distributionId = await resolveDistributionId(identifierOrUrl);
        console.log(`Initiating CloudFront cache invalidation for distribution ${distributionId}...`);
        const invalidationResponse = await cloudfrontClient.createInvalidation({
            DistributionId: distributionId,
            InvalidationBatch: {
                Paths: {
                    Quantity: 1,
                    Items: ['/*'],
                },
                CallerReference: `invalidation-${Date.now()}`,
            },
        }).promise();
        console.log(`CloudFront cache invalidation initiated successfully. Invalidation ID: ${invalidationResponse.Invalidation?.Id}`);
        console.log(`Please note that it may take a few minutes for changes to propagate across all edge locations.`);
    }
    catch (error) {
        console.error(`Error initiating CloudFront cache invalidation:`, error);
        throw new Error(`Failed to initiate cache invalidation: ${error.message}`);
    }
};
async function fetchWithTimeout(url, init = {}, timeoutMs = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    }
    finally {
        clearTimeout(timer);
    }
}
/**
 * Try HEAD first (fast), then GET with cache-bust to avoid stale errors/CDN warmup issues.
 * Returns true only if the response is ok (2xx).
 */
async function isCloudFrontDeployed(url, timeoutMs = 20000) {
    try {
        const head = await fetchWithTimeout(url, { method: "HEAD", cache: "no-store", redirect: "follow" }, timeoutMs);
        if (head.ok) {
            console.log(`CloudFront HEAD ok: ${url} → ${head.status}`);
            return true;
        }
    }
    catch (e) {
        // swallow; we'll try GET next
        console.warn("CloudFront HEAD failed:", e?.message ?? e);
    }
    try {
        const cacheBust = url.includes("?") ? `${url}&t=${Date.now()}` : `${url}?t=${Date.now()}`;
        const get = await fetchWithTimeout(cacheBust, { method: "GET", cache: "no-store", redirect: "follow", headers: { Accept: "text/html" } }, timeoutMs);
        console.log(`CloudFront GET: ${url} → ${get.status}`);
        return get.ok;
    }
    catch (e) {
        // Common cases: ENOTFOUND (DNS not ready), AbortError (timeout)
        console.warn("CloudFront GET failed:", e?.message ?? e);
        return false;
    }
}
exports.isCloudFrontDeployed = isCloudFrontDeployed;
/**
 * Poll until CloudFront is live or the overall deadline is hit.
 * Options:
 *  - totalTimeoutMs: overall time budget
 *  - intervalMs: wait between polls
 *  - perCheckTimeoutMs: timeout for each HEAD/GET probe
 */
async function waitForCloudFront(url, opts = {}) {
    const totalTimeoutMs = opts.totalTimeoutMs ?? 120000; // 2 min default
    const intervalMs = opts.intervalMs ?? 5000; // poll every 5s
    const perCheckTimeoutMs = opts.perCheckTimeoutMs ?? 4000;
    const deadline = Date.now() + totalTimeoutMs;
    let attempt = 0;
    while (Date.now() < deadline) {
        attempt += 1;
        const ok = await isCloudFrontDeployed(url, perCheckTimeoutMs);
        if (ok)
            return true;
        const remaining = deadline - Date.now();
        console.log(`Waiting for CloudFront... attempt ${attempt}, remaining ~${Math.max(0, Math.round(remaining / 1000))}s`);
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    return false;
}
exports.waitForCloudFront = waitForCloudFront;
//#endregion
/* ---------- Build Error Capture ---------- */
function captureBuildErrors(outputDir) {
    try {
        const buildLog = (0, child_process_1.execSync)("npm run build 2>&1", {
            cwd: outputDir,
            encoding: "utf-8",
        });
        // Check if build failed
        if (buildLog.includes("error") ||
            buildLog.includes("Error") ||
            buildLog.includes("failed") ||
            buildLog.includes("Failed")) {
            return buildLog;
        }
        return "";
    }
    catch (error) {
        return (error.stdout?.toString() || error.stderr?.toString() || error.message);
    }
}
/* ---------- Cleanup Helper ---------- */
const cleanupGeneratedFolder = (projectId) => {
    const outputDir = path_1.default.join("generated", projectId);
    try {
        if (fs_1.default.existsSync(outputDir)) {
            fs_1.default.rmSync(outputDir, { recursive: true, force: true });
            console.log(`Cleaned up generated folder for project: ${projectId}`);
        }
    }
    catch (error) {
        console.error(`Error cleaning up generated folder for ${projectId}:`, error);
    }
};
/* ---------- Main generator (NDJSON progress) ---------- */
async function* generateFullProjectStream(prompt, projectId, previousMessages, sitemap, projectData, maxRetries = Number(process.env.GENERATOR_MAX_RETRIES || 10)) {
    const outputDir = path_1.default.join("generated", projectId);
    const rimrafSafe = (dir) => {
        try {
            fs_1.default.rmSync(dir, { recursive: true, force: true });
        }
        catch (error) {
            console.error("Error:", error);
        }
    };
    const cleanStart = (attempt) => {
        try {
            killPortProcess(4173);
        }
        catch (error) {
            console.error("Error:", error);
        }
        if (attempt > 1)
            rimrafSafe(outputDir);
    };
    const attemptOnce = async function* (buildErrors = [], npmErrors = []) {
        const wantsUpdate = previousMessages.length > 0;
        // Ensure folder exists
        if (!fs_1.default.existsSync(outputDir))
            fs_1.default.mkdirSync(outputDir, { recursive: true });
        // Rehydrate baseline from previous messages if the folder is empty
        const isEmpty = fs_1.default.readdirSync(outputDir).length === 0;
        if (wantsUpdate && isEmpty) {
            for (const msg of previousMessages) {
                if (!msg.content?.includes("// 📄"))
                    continue;
                const re = /\/\/\s📄\s([^\n]+)\n([\s\S]*?)(?=\/\/\s📄\s[^\n]+\n|$)/g;
                let m;
                while ((m = re.exec(msg.content)) !== null) {
                    let rel = m[1]?.trim() || "";
                    const content = (m[2] ?? "").replace(/\s+$/, "");
                    if (!rel)
                        continue;
                    // Map public/index.html → index.html in root
                    if (rel === "public/index.html")
                        rel = "index.html";
                    if (rel.endsWith("/public/index.html"))
                        rel = rel.replace(/\/public\/index\.html$/, "/index.html");
                    const full = path_1.default.join(outputDir, rel);
                    fs_1.default.mkdirSync(path_1.default.dirname(full), { recursive: true });
                    fs_1.default.writeFileSync(full, content);
                }
            }
        }
        // If user asked for update but we still have no baseline, bail with a warning
        const hasBaseline = fs_1.default.existsSync(outputDir) && fs_1.default.readdirSync(outputDir).length > 0;
        if (wantsUpdate && !hasBaseline) {
            yield JSON.stringify({
                status: "warning",
                message: "No existing site found. Please generate the full project once before requesting updates.",
            });
            yield JSON.stringify({
                status: "error",
                message: "Missing baseline; cannot update.",
            });
            return;
        }
        let fullPrompt = `${basePrompt_1.basePrompt}\n\n## USER REQUEST:\n${prompt}`;
        if (sitemap)
            fullPrompt += `\n\n## EXISTING PROJECT DATA:\n${sitemap}`;
        if (projectData)
            fullPrompt += `\n\n## PROJECT DATA:\n${JSON.stringify(projectData)}`;
        if (npmErrors.length > 0) {
            fullPrompt += `\n\n## PREVIOUS NPM INSTALLATION ERRORS (PLEASE FIX THESE):\n${npmErrors.join("\n\n")}`;
        }
        // Add build errors to prompt for learning
        if (buildErrors.length > 0) {
            fullPrompt += `\n\n## PREVIOUS BUILD ERRORS (PLEASE FIX THESE):\n${buildErrors.join("\n\n")}`;
        }
        console.log("buildErrors", buildErrors);
        let contextPrompt = "## CHAT HISTORY CONTEXT:\n";
        (previousMessages || []).forEach((m) => {
            contextPrompt += `${m.role.toUpperCase()}: ${m.content}\n\n`;
        });
        contextPrompt += `\n## CURRENT GENERATION TASK:\n${fullPrompt}`;
        yield JSON.stringify({
            status: "started",
            message: "Starting project generation...",
        });
        // ----- model selection -----
        let streamBundle = null;
        for (const m of candidateModels) {
            try {
                const picked = await startStreamWith(m, contextPrompt);
                streamBundle = { iter: picked.iter, stop: picked.stop };
                yield JSON.stringify({ status: "model_selected", model: m });
                break;
            }
            catch (e) {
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
        // ----- parser state -----
        const DELIM = "// 📄 ";
        const GUARD = Math.max(16, DELIM.length);
        let buffer = "";
        let lastDelta = "";
        let activeFilePath = null;
        let activeStream = null;
        let activeBytes = 0;
        let activeIsUpdate = false;
        let completeProjectContent = "";
        const fileSummaries = [];
        const closedFiles = new Set();
        let _notesStream = null;
        const writeChunkLocal = (stream, data) => new Promise((resolve) => {
            if (data && !stream.write(data))
                stream.once("drain", resolve);
            else
                resolve();
        });
        const getNotesStream = () => {
            if (_notesStream)
                return _notesStream;
            const notesPath = path_1.default.join(outputDir, "docs/NOTES.md");
            fs_1.default.mkdirSync(path_1.default.dirname(notesPath), { recursive: true });
            _notesStream = fs_1.default.createWriteStream(notesPath, { flags: "a" });
            return _notesStream;
        };
        const mapPath = (rel) => {
            if (rel === "public/index.html")
                return "index.html";
            if (rel.endsWith("/public/index.html"))
                return rel.replace(/\/public\/index\.html$/, "/index.html");
            return rel;
        };
        const closeActiveIfReal = async () => {
            const closed = activeFilePath;
            const bytes = activeBytes;
            const wasUpdate = activeIsUpdate;
            if (activeStream && activeStream !== _notesStream) {
                await new Promise((resolve) => activeStream.end(() => resolve()));
                if (activeFilePath)
                    closedFiles.add(activeFilePath);
            }
            activeStream = null;
            activeFilePath = null;
            activeBytes = 0;
            activeIsUpdate = false;
            if (closed) {
                fileSummaries.push({
                    file: closed,
                    diff: wasUpdate ? "Edited" : "Generated",
                });
            }
            return closed ? { path: closed, bytes, isUpdate: wasUpdate } : null;
        };
        let sawSentinel = false;
        for await (const chunk of streamBundle.iter) {
            let delta = chunk?.choices?.[0]?.delta?.content ?? "";
            delta = sanitizeModelChunk(delta);
            if (!delta)
                continue;
            // (removed) skip-equal-chunk check to avoid accidental drops
            if (delta.includes("<end_of_rules_sentinel")) {
                sawSentinel = true; /* let stream end naturally */
            }
            lastDelta = delta;
            console.log(delta, "deltadelta");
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
                            if (toWrite)
                                await writeChunkLocal(ns, toWrite);
                            buffer = buffer.slice(buffer.length - GUARD);
                        }
                        break;
                    }
                    if (headerIdx > 0) {
                        const pre = buffer.slice(0, headerIdx);
                        if (pre.trim())
                            await writeChunkLocal(getNotesStream(), pre);
                        buffer = buffer.slice(headerIdx);
                    }
                    const nl = buffer.indexOf("\n");
                    if (nl === -1)
                        break;
                    const rawPath = buffer.slice(DELIM.length, nl).trim();
                    const filePathRel = mapPath(rawPath);
                    buffer = buffer.slice(nl + 1);
                    if (!filePathRel ||
                        filePathRel.startsWith("Note") ||
                        filePathRel.startsWith("<end_of_rules_sentinel") ||
                        filePathRel.startsWith("```")) {
                        activeStream = getNotesStream();
                        activeFilePath = "docs/NOTES.md";
                        activeBytes = 0;
                        activeIsUpdate = false;
                        continue;
                    }
                    // 🔁 If the file was already closed once, RESUME (append) instead of skipping
                    if (closedFiles.has(filePathRel)) {
                        const fullResume = path_1.default.join(outputDir, filePathRel);
                        fs_1.default.mkdirSync(path_1.default.dirname(fullResume), { recursive: true });
                        activeStream = fs_1.default.createWriteStream(fullResume, { flags: "a", encoding: "utf8" }); // append mode
                        activeFilePath = filePathRel;
                        activeBytes = 0;
                        activeIsUpdate = true;
                        yield JSON.stringify({ status: "file_resumed", file: filePathRel });
                        continue;
                    }
                    const full = path_1.default.join(outputDir, filePathRel);
                    const existedBefore = fs_1.default.existsSync(full);
                    fs_1.default.mkdirSync(path_1.default.dirname(full), { recursive: true });
                    activeStream = fs_1.default.createWriteStream(full, { flags: "w", encoding: "utf8" });
                    activeFilePath = filePathRel;
                    activeBytes = 0;
                    activeIsUpdate = existedBefore;
                    // 🔔 Start event with isUpdate
                    yield JSON.stringify({
                        status: "file_started",
                        file: filePathRel,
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
                }
                else {
                    const toWrite = buffer.slice(0, nextHeaderIdx);
                    if (toWrite) {
                        await writeChunkLocal(activeStream, toWrite);
                        activeBytes += Buffer.byteLength(toWrite, "utf8");
                    }
                    buffer = buffer.slice(nextHeaderIdx);
                    const closed = await closeActiveIfReal();
                    if (closed) {
                        try {
                            await postprocessFile(path_1.default.join(outputDir, closed.path));
                        }
                        catch (error) {
                            console.error("Error:", error);
                        }
                        yield JSON.stringify({
                            status: "file_completed",
                            file: closed.path,
                            bytes: closed.bytes,
                            isUpdate: closed.isUpdate,
                        });
                        // ✅ EARLY STOP: all required files present
                        if (validateCompleteGeneration(outputDir)) { /* do not hard-stop; wait for stream end */ }
                    }
                }
            }
            // If sentinel hit or stream stopped, break outer read loop
            if (sawSentinel)
                break;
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
                    file: closed.path,
                    bytes: closed.bytes,
                    isUpdate: closed.isUpdate,
                });
            }
        }
        else if (buffer.trim()) {
            await writeChunkLocal(getNotesStream(), buffer);
            buffer = "";
        }
        if (_notesStream)
            await new Promise((resolve) => _notesStream.end(() => resolve()));
        // Move public/index.html -> index.html if needed
        const rootIndex = path_1.default.join(outputDir, "index.html");
        const publicIndex = path_1.default.join(outputDir, "public", "index.html");
        if (!fs_1.default.existsSync(rootIndex) && fs_1.default.existsSync(publicIndex)) {
            fs_1.default.mkdirSync(path_1.default.dirname(rootIndex), { recursive: true });
            fs_1.default.renameSync(publicIndex, rootIndex);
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
        try {
            const npmError = installDependencies(outputDir);
            if (npmError) {
                throw new Error(npmError);
            }
            yield JSON.stringify({
                status: "dependencies_install_complete",
                message: "Dependencies installed.",
            });
        }
        catch (e) {
            const errorMessage = e?.message || e;
            yield JSON.stringify({
                status: "npm_install_error",
                message: "NPM installation failed, we are retrying...",
                fullError: errorMessage,
            });
            throw new Error(`NPM install failed with errors: ${errorMessage}`);
        }
        yield JSON.stringify({
            status: "build_start",
            message: "Running vite build...",
        });
        // Capture build errors for learning
        const buildError = captureBuildErrors(outputDir);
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
        (0, child_process_1.spawn)("npm", ["run", "preview"], {
            cwd: outputDir,
            detached: true,
            stdio: "ignore",
            shell: true,
        }).unref();
        yield JSON.stringify({
            status: "deploying",
            message: "Deploying to S3 static hosting…",
        });
        // Upload + emit URL
        const DIST_FOLDER_PATH = path_1.default.join(outputDir, "dist");
        const bucketName = process.env.S3_TEMP_BUCKET_NAME || "";
        try {
            try {
                await s3Client.send(new client_s3_1.HeadBucketCommand({ Bucket: bucketName }));
                console.log(`S3 bucket ${bucketName} already exists.`);
            }
            catch (error) {
                if (error.name === "NotFound" || error.name === "Forbidden") {
                    console.log(`S3 bucket ${bucketName} does not exist. Creating...`);
                    await s3Client.send(new client_s3_1.CreateBucketCommand({ Bucket: bucketName }));
                    console.log(`S3 bucket ${bucketName} created.`);
                }
                else {
                    throw error;
                }
            }
            await updateS3BucketPolicy(bucketName);
            await setS3LifecyclePolicy(bucketName);
            await setS3WebsiteConfiguration(bucketName);
            await uploadDirectoryToS3(DIST_FOLDER_PATH, bucketName, projectId);
            const s3Url = `http://${bucketName}.s3-website.${process.env.AWS_REGION}.amazonaws.com/${projectId}/`;
            // Store s3Url in db
            const oai = await createCloudFrontOAI(`${projectId}-oai`, `OAI for ${projectId}`);
            const cloudfrontUrl = await createCloudFrontDistribution(bucketName, projectId, oai.id);
            await invalidateCloudFrontCache(cloudfrontUrl.split('/').pop() || '');
            console.log(cloudfrontUrl, "cloudfrontUrlcloudfrontUrl");
            await project_model_1.ProjectModel.findByIdAndUpdate(projectId, {
                s3Url: s3Url,
                cloudfrontUrl: `https://${cloudfrontUrl}`
            });
            // Emit s3Url to frontend
            yield JSON.stringify({
                status: "deploying_done",
                message: "Deploying to S3 Done",
                url: s3Url
            });
            (0, socketService_1.emitS3Url)(projectId, s3Url);
            // BEFORE (returns a Promise you logged as <pending>)
            // AFTER (await it)
            const isDeploy = await waitForCloudFront(`https://${cloudfrontUrl}`, {
                totalTimeoutMs: 100000,
                intervalMs: 6000,
                perCheckTimeoutMs: 4000 // each probe has its own timeout
            });
            console.log(isDeploy, "isDeployisDeployisDeploy");
            if (!isDeploy) {
                yield JSON.stringify({ status: "cloudfront_start", content: `https://${cloudfrontUrl}` });
            }
            else {
                yield JSON.stringify({ status: "cloudfront_end", content: `https://${cloudfrontUrl}`, isDeploy });
            }
            const userMsg = { role: "user", content: prompt };
            const assistantMsg = {
                role: "assistant",
                content: `Your site is ready 🎉 <a href="https://${cloudfrontUrl}" target="_blank" rel="noopener noreferrer" style="color: blue; text-decoration: underline; font-weight: bold;">Preview Url</a>`,
            };
            yield JSON.stringify({ status: "complete", s3Url, cloudfrontUrl: `https://${cloudfrontUrl}` });
            await (0, chatUtils_1.saveChatMessage)(projectId, userMsg, completeProjectContent, [], []);
            await (0, chatUtils_1.saveChatMessage)(projectId, assistantMsg, completeProjectContent, [], fileSummaries);
            yield JSON.stringify({
                status: "github_push_start",
                message: "Pushing generated project to GitHub…",
            });
            await (0, deployment_controller_1.pushProjectToGithub)(projectId);
            yield JSON.stringify({
                status: "github_push_complete",
                message: "GitHub push finished.",
            });
            // Clean up generated/{projectId} after success
            fs_1.default.rmSync(outputDir, { recursive: true, force: true });
        }
        catch (error) {
            yield JSON.stringify({
                status: "error",
                message: `Deployment failed: ${error?.message || error}`,
            });
            return;
        }
        yield JSON.stringify({ status: "done" });
    };
    // ---------- Retry Orchestration ----------
    const buildErrors = [];
    const npmErrors = [];
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        console.log(`Generation attempt: ${attempt}`);
        fs_1.default.rmSync(outputDir, { recursive: true, force: true });
        cleanStart(attempt);
        let sawError = false;
        let errorMessage = "";
        let buildError = "";
        let npmError = "";
        try {
            for await (const evt of attemptOnce(buildErrors, npmErrors)) {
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
                            buildErrors.push(`Attempt ${attempt} build error:\n${buildError}`);
                        }
                        break;
                    }
                    if (obj?.status === "npm_install_error") {
                        sawError = true;
                        errorMessage = obj.message || "NPM install error";
                        npmError = obj.fullError || "";
                        if (npmError) {
                            npmErrors.push(`Attempt ${attempt} npm install error:\n${npmError}`);
                        }
                        break;
                    }
                    if (obj?.status === "done") {
                        return;
                    }
                }
                catch {
                    // ignore non-JSON
                }
            }
        }
        catch (error) {
            sawError = true;
            errorMessage = error.message || "Unknown error occurred";
        }
        if (!sawError) {
            return;
        }
        // Clean up on error
        try {
            killPortProcess(4173);
        }
        catch (error) {
            console.error("Error:", error);
        }
        // Always clean up the generated folder on error
        cleanupGeneratedFolder(projectId);
        if (attempt < maxRetries) {
            yield JSON.stringify({
                status: "retrying",
                attempt,
                nextAttempt: attempt + 1,
                message: `Attempt ${attempt} failed: ${errorMessage}. Cleaned working directory and retrying with error feedback.`,
                hasBuildErrors: buildErrors.length > 0,
                hasNpmErrors: npmErrors.length > 0,
            });
            // Add a small delay before retry
            await new Promise((resolve) => setTimeout(resolve, 1000));
            continue;
        }
        else {
            yield JSON.stringify({
                status: "error",
                message: `All ${maxRetries} attempts failed. Last error: ${errorMessage}. Generated folder has been cleaned up.`,
                cleanup: true,
            });
            return;
        }
    }
}
exports.generateFullProjectStream = generateFullProjectStream;
