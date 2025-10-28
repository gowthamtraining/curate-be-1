"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const http_proxy_middleware_1 = require("http-proxy-middleware");
const path_1 = __importDefault(require("path"));
const http_1 = __importDefault(require("http"));
const child_process_1 = require("child_process");
const apps = new Map();
const proxyCache = new Map();
let nextPort = 5173;
function waitForPort(port, retries = 20, delay = 500) {
    return new Promise((resolve, reject) => {
        const check = () => {
            const req = http_1.default.get(`http://localhost:${port}`, () => resolve(true));
            req.on("error", () => {
                if (retries === 0)
                    return reject(new Error(`Port ${port} not responding`));
                setTimeout(check, delay);
                retries--;
            });
        };
        check();
    });
}
function createApp(appId, appPath) {
    if (apps.has(appId))
        return apps.get(appId);
    const port = nextPort++;
    const proc = (0, child_process_1.spawn)(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "dev"], {
        cwd: appPath,
        env: { ...process.env, PORT: port.toString() },
        stdio: "inherit",
    });
    const appInfo = { port, process: proc };
    apps.set(appId, appInfo);
    console.log(`[LAUNCH] App ${appId} started on port ${port}`);
    return appInfo;
}
const dynamicAppProxy = express_1.default.Router();
dynamicAppProxy.use("/app/:id", async (req, res, next) => {
    const appId = req.params.id;
    const appPath = path_1.default.resolve(__dirname, "../apps", appId);
    const { port } = createApp(appId, appPath);
    if (!proxyCache.has(appId)) {
        try {
            await waitForPort(port);
            console.log(`[READY] App ${appId} ready on port ${port}`);
            const proxy = (0, http_proxy_middleware_1.createProxyMiddleware)({
                target: `http://localhost:${port}/app/${appId}/`,
                changeOrigin: true,
                ws: true,
            });
            proxyCache.set(appId, proxy);
        }
        catch (err) {
            console.error(`[ERROR] App ${appId} did not start in time`);
            return res.status(502).send("App is not ready yet");
        }
    }
    return proxyCache.get(appId)(req, res, next);
});
exports.default = dynamicAppProxy;
