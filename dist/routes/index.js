"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const auth_routes_1 = __importDefault(require("./auth.routes"));
const projects_routes_1 = __importDefault(require("./projects.routes"));
const subscription_routes_1 = __importDefault(require("./subscription.routes"));
const global_1 = require("../utils/global");
const authMiddleware_1 = require("../middlewares/authMiddleware");
const deployment_routes_1 = __importDefault(require("./deployment.routes"));
const router = express_1.default.Router();
// Health check route
router.get("/health-check", (req, res) => {
    const uptime = process.uptime();
    const timestamp = (0, global_1.getFormattedTimestamp)();
    res.status(200).json({
        message: "API is working.",
        uptime: (0, global_1.formatUptime)(uptime),
        timestamp,
    });
});
// Auth routes
router.use("/auth", auth_routes_1.default);
// Protected routes
router.use("/projects", authMiddleware_1.verifyToken, projects_routes_1.default);
router.use("/subscription", subscription_routes_1.default);
router.use("/deploy", deployment_routes_1.default);
exports.default = router;
