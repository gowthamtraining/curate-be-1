import express, { Request, Response, NextFunction } from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import path from "path";
import http from "http";
import { spawn } from "child_process";

const apps = new Map<string, { port: number; process: any }>();
const proxyCache = new Map<string, any>();
let nextPort = 5173;

function waitForPort(
  port: number,
  retries = 20,
  delay = 500
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`http://localhost:${port}`, () => resolve(true));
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

function createApp(appId: string, appPath: string) {
  if (apps.has(appId)) return apps.get(appId)!;

  const port = nextPort++;
  const proc = spawn(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["run", "dev"],
    {
      cwd: appPath,
      env: { ...process.env, PORT: port.toString() },
      stdio: "inherit",
    }
  );

  const appInfo = { port, process: proc };
  apps.set(appId, appInfo);

  console.log(`[LAUNCH] App ${appId} started on port ${port}`);
  return appInfo;
}

const dynamicAppProxy = express.Router();

dynamicAppProxy.use(
  "/app/:id",
  async (req: Request, res: Response, next: NextFunction) => {
    const appId = req.params.id;
    const appPath = path.resolve(__dirname, "../apps", appId);

    const { port } = createApp(appId, appPath);

    if (!proxyCache.has(appId)) {
      try {
        await waitForPort(port);
        console.log(`[READY] App ${appId} ready on port ${port}`);

        const proxy = createProxyMiddleware({
          target: `http://localhost:${port}/app/${appId}/`,
          changeOrigin: true,
          ws: true,
        });

        proxyCache.set(appId, proxy);
      } catch (err) {
        console.error(`[ERROR] App ${appId} did not start in time`);
        return res.status(502).send("App is not ready yet");
      }
    }

    return proxyCache.get(appId)(req, res, next);
  }
);

export default dynamicAppProxy;
