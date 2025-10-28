"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const mongoose_1 = __importDefault(require("mongoose"));
const dotenv_1 = __importDefault(require("dotenv"));
const cors_1 = __importDefault(require("cors"));
const path_1 = __importDefault(require("path"));
const http_1 = __importDefault(require("http"));
const passport_1 = __importDefault(require("passport"));
const express_session_1 = __importDefault(require("express-session"));
const passport_github2_1 = require("passport-github2");
const child_process_1 = require("child_process");
const routes_1 = __importDefault(require("./routes"));
const user_model_1 = require("./models/user.model");
const fs_1 = __importDefault(require("fs"));
const socketService_1 = require("./utils/socketService");
const express_rate_limit_1 = require("express-rate-limit");
dotenv_1.default.config();
// ---------- EXPRESS SETUP ----------
const app = (0, express_1.default)();
const PORT = process.env.PORT || 5000;
let limiter = (0, express_rate_limit_1.rateLimit)({
    windowMs: 10 * 60 * 1000,
    limit: 400,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ipv6Subnet: 56,
});
app.use(limiter);
// ---------- Block malicious requests ----------
app.use((req, res, next) => {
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
    console.log(`[${req.method}] ${req.originalUrl} test-z1`);
    next();
});
// Allowed origins (frontend domains)
const allowedOrigins = [
    "https://app.akinocurate.com",
    "https://curate-app.akinolabs.io",
    "http://localhost:5173"
];
app.use((0, cors_1.default)({
    origin: function (origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        }
        else {
            callback(new Error("Not allowed by CORS: " + origin));
        }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
}));
// Important: Only apply json parsing to non-webhook routes
app.use((req, res, next) => {
    if (req.originalUrl === "/subscription/webhook") {
        next();
    }
    else {
        express_1.default.json()(req, res, next);
    }
});
app.use((0, express_session_1.default)({
    secret: process.env.SESSION_SECRET || "your_default_session_secret",
    resave: false,
    saveUninitialized: false,
}));
const httpServer = (0, socketService_1.initializeSocket)(app);
// ================== ✅ Asset and SPA Routes ==================
// Serve static assets for each project
const ROOT_DIR = path_1.default.join(__dirname, "..");
// ✅ Serve static assets like JS, CSS etc.
app.use("/preview", (req, res, next) => {
    const match = req.url.match(/^\/([^/]+)\/assets\/(.+)$/);
    if (!match)
        return next();
    const [, projectId, assetFile] = match;
    const assetPath = path_1.default.join(__dirname, "generated", projectId, "dist", "assets");
    const serve = express_1.default.static(assetPath);
    req.url = "/" + assetFile; // Modify req.url to match actual file path
    serve(req, res, next);
});
// ✅ Serve index.html for direct /preview/:projectId
app.get("/preview/:projectId", (req, res) => {
    const { projectId } = req.params;
    const indexPath = path_1.default.join(ROOT_DIR, "generated", projectId, "dist", "index.html");
    console.log("📁 Looking for:", indexPath);
    if (fs_1.default.existsSync(indexPath)) {
        res.sendFile(indexPath);
    }
    else {
        res.status(404).send("index.html not found");
    }
});
// ✅ SPA fallback route for React/Vite routing (e.g., /preview/:projectId/some/page)
app.get(/^\/preview\/([^\/]+)(\/.*)?$/, (req, res) => {
    const projectId = req.params[0];
    const indexPath = path_1.default.join(ROOT_DIR, "generated", projectId, "dist", "index.html");
    console.log("📁 Looking for:", indexPath);
    if (fs_1.default.existsSync(indexPath)) {
        res.sendFile(indexPath);
    }
    else {
        res.status(404).send("index.html not found");
    }
});
app.use(passport_1.default.initialize());
app.use(passport_1.default.session());
// ---------- PASSPORT SETUP ----------
passport_1.default.use(new passport_github2_1.Strategy({
    clientID: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    callbackURL: process.env.GITHUB_CALLBACK_URL,
    scope: ["user:email", "repo"],
    passReqToCallback: true,
}, async (req, accessToken, refreshToken, profile, done) => {
    try {
        const state = req.query.state || "";
        const isConnection = state.startsWith("connect:");
        let user;
        if (isConnection) {
            // Connection flow - update existing user
            const userId = state.split(":")[1];
            user = await user_model_1.UserModel.findById(userId);
            if (!user) {
                return done(new Error("User not found"));
            }
            user.githubId = profile.id;
            user.githubUsername = profile.username;
            user.githubAccessToken = accessToken;
            user.isGithubConnected = true;
            await user.save();
        }
        else {
            // Login flow - find or create user
            user = await user_model_1.UserModel.findOne({
                githubId: profile.id,
                isPureGithubAccount: true,
            });
            if (!user) {
                user = await user_model_1.UserModel.create({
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
            }
            else {
                user.githubAccessToken = accessToken;
                await user.save();
            }
        }
        done(null, user);
    }
    catch (error) {
        done(error);
    }
}));
passport_1.default.serializeUser((user, done) => done(null, user));
passport_1.default.deserializeUser((user, done) => done(null, user));
// ---------- ROUTES ----------
app.use("/", routes_1.default);
// ---------- DYNAMIC PROXY FOR REACT APPS ----------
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
// ---------- HTTP SERVER ----------
const server = http_1.default.createServer(app);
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
mongoose_1.default
    .connect(process.env.MONGODB_URL)
    .then(() => {
    console.log("MongoDB connected");
    httpServer.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
})
    .catch((error) => {
    console.error("MongoDB connection error:", error);
});
