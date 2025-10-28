import express, { Application, NextFunction, Request, Response } from "express";
import mongoose, { Document } from "mongoose";
import dotenv from "dotenv";
import cors from "cors";
import path from "path";
import http from "http";
import os from "node:os";
import passport from "passport";
import session from "express-session";
import {
  Strategy as GitHubStrategy,
  Profile as GitHubProfile,
} from "passport-github2";
import { spawn } from "child_process";

import routes from "./routes";
import { UserModel } from "./models/user.model";
import jwt from "jsonwebtoken";
import fs from "fs";
import { initializeSocket } from "./utils/socketService";
import { rateLimit } from "express-rate-limit";

dotenv.config();

// ---------- USER INTERFACE ----------
interface IUser extends Document {
  githubId: string;
  userName: string;
  avatar: string;
  verified: boolean;
  githubUsername: string;
  email?: string | null;
}

// ---------- EXPRESS SETUP ----------
const app: Application = express();

app.set("trust proxy", 1);

const PORT = process.env.PORT || 5000;

let limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 400,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  ipv6Subnet: 56,
});
app.use(limiter);

const RAW_WEBHOOK_PATHS = new Set([
  "/subscription/webhook", // if router is mounted at "/"
  "/api/subscription/webhook", // if you mount at "/api"
]);

// ---------- Block malicious requests ----------
app.use((req: Request, res: Response, next: NextFunction): void => {
  const blockPatterns = [
    /wp-admin/i,
    /wp-json/i,
    /\.php/i,
    /phpunit/i,
    /owa/i,
    /pdown/i,
    /developmentserver/i,
  ];

  if (blockPatterns.some((pattern) => pattern.test(req.url))) {
    console.warn(`🚨 Blocked suspicious request from ${req.ip}: ${req.url}`);
    res.status(403).end("Forbidden");
    return;
  }

  next();
});

app.use((req, res, next) => {
  // Strip query + trailing slash without allocating URL object
  const pathOnly = req.originalUrl.split("?")[0].replace(/\/+$/, "");

  // Helpful log while debugging:
  // console.log("RAW bypass check:", pathOnly);

  if (RAW_WEBHOOK_PATHS.has(pathOnly)) {
    // Do NOT apply express.json here; route will add express.raw itself
    return next();
  }
  return express.json()(req, res, next);
});

// Allowed origins (frontend domains)
const allowedOrigins = [
  "https://app.akinocurate.com",
  "https://curate-app.akinolabs.io",
  "http://localhost:9003",
  "http://localhost:5173",
  "http://192.168.3.104:9003",
  "http://localhost:3000"
];
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS: " + origin));
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  })
);

// Important: Only apply json parsing to non-webhook routes

app.use(
  session({
    secret: process.env.SESSION_SECRET || "your_default_session_secret",
    resave: false,
    saveUninitialized: false,
  })
);
const httpServer = initializeSocket(app);

// ================== ✅ Asset and SPA Routes ==================

// Serve static assets for each project
const ROOT_DIR = path.join(__dirname, "..");

// ✅ Serve static assets like JS, CSS etc.
app.use("/preview", (req, res, next) => {
  const match = req.url.match(/^\/([^/]+)\/assets\/(.+)$/);
  if (!match) return next();

  const [, projectId, assetFile] = match;

  const assetPath = path.join(
    __dirname,
    "generated",
    projectId,
    "dist",
    "assets"
  );
  const serve = express.static(assetPath);

  req.url = "/" + assetFile; // Modify req.url to match actual file path
  serve(req, res, next);
});

// ✅ Serve index.html for direct /preview/:projectId
app.get("/preview/:projectId", (req, res) => {
  const { projectId } = req.params;
  const indexPath = path.join(
    ROOT_DIR,
    "generated",
    projectId,
    "dist",
    "index.html"
  );

  console.log("📁 Looking for:", indexPath);

  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send("index.html not found");
  }
});

// ✅ SPA fallback route for React/Vite routing (e.g., /preview/:projectId/some/page)
app.get(/^\/preview\/([^\/]+)(\/.*)?$/, (req, res) => {
  const projectId = req.params[0];
  const indexPath = path.join(
    ROOT_DIR,
    "generated",
    projectId,
    "dist",
    "index.html"
  );

  console.log("📁 Looking for:", indexPath);

  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send("index.html not found");
  }
});

app.use(passport.initialize());
app.use(passport.session());

// ---------- PASSPORT SETUP ----------
passport.use(
  new GitHubStrategy(
    {
      clientID: process.env.GITHUB_CLIENT_ID!,
      clientSecret: process.env.GITHUB_CLIENT_SECRET!,
      callbackURL: process.env.GITHUB_CALLBACK_URL!,
      scope: ["user:email", "repo"],
      passReqToCallback: true,
    },
    async (
      req: express.Request,
      accessToken: string,
      refreshToken: string,
      profile: any,
      done: (error: any, user?: any) => void
    ) => {
      try {
        const state = (req.query.state as string) || "";
        const isConnection = state.startsWith("connect:");

        let user;
        if (isConnection) {
          // Connection flow - update existing user
          const userId = state.split(":")[1];
          user = await UserModel.findById(userId);

          if (!user) {
            return done(new Error("User not found"));
          }

          user.githubId = profile.id;
          user.githubUsername = profile.username;
          user.githubAccessToken = accessToken;
          user.isGithubConnected = true;

          await user.save();
        } else {
          // Login flow - find or create user
          user = await UserModel.findOne({
            githubId: profile.id,
            isPureGithubAccount: true,
          });

          if (!user) {
            user = await UserModel.create({
              githubId: profile.id,
              userName: profile.username,
              avatar: profile.photos?.[0]?.value || "",
              verified: true,
              githubUsername: profile.username || "",
              email: profile.emails?.[0]?.value || null,
              isPureGithubAccount: true,
              githubAccessToken: accessToken,
              isNewUser: true,
            });
          } else {
            user.githubAccessToken = accessToken;
            await user.save();
          }
        }

        done(null, user);
      } catch (error) {
        done(error);
      }
    }
  )
);

passport.serializeUser((user: any, done) => done(null, user));
passport.deserializeUser((user: any, done) => done(null, user));

// ---------- ROUTES ----------
app.use("/", routes);

// ---------- DYNAMIC PROXY FOR REACT APPS ----------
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

// ---------- HTTP SERVER ----------
const server = http.createServer(app);
server.setTimeout(600000); // 10 minutes

// ---------- MONGODB ----------
// app.get(
//   "/auth/github",
//   passport.authenticate("github", { scope: ["user:email"] })
// );

// app.get(
//   "/auth/github/callback",
//   passport.authenticate("github", { failureRedirect: "/" }),
//   (req: Request, res: Response, next: NextFunction) => {
//     const user = req.user as {
//       email: string;
//       username: string;
//       _id: string;
//     };

//     if (!user) {
//       return res.redirect("/"); // fallback if user not set
//     }

//     const JWT_SECRET = process.env.JWT_SECRET || "your_default_secret";
//     const token = jwt.sign(
//       {
//         email: user.email,
//         username: user.username,
//         id: user._id,
//       },
//       JWT_SECRET,
//       { expiresIn: "2d" }
//     );

//     const userString = JSON.stringify({
//       email: user.email,
//       username: user.username,
//       id: user._id,
//     }).replace(/</g, "\\u003c");

//     res.send(`
//       <html>
//       <body>
//         <script>
//           window.opener.postMessage({
//             token: '${token}',
//             user: ${userString}
//           }, '${process.env.BASE_URL}');
//           window.close();
//         </script>
//       </body>
//       </html>
//     `);
//   }
// );

// MongoDB connection

function getLocalIPv4(): string | undefined {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) return net.address;
    }
  }
}


mongoose.connect(process.env.MONGODB_URL as string)
  .then(() => {
    console.log("MongoDB connected");
    const ip = getLocalIPv4();
    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on:`);
      console.log(`  http://localhost:${PORT}`);
      if (ip) console.log(`  http://${ip}:${PORT}`);
    });
  })
  .catch((error) => {
    console.error("MongoDB connection error:", error);
  });

