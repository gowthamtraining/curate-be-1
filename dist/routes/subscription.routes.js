"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const controllers_1 = require("../controllers");
const stripeWebhookMiddleware_1 = require("../middlewares/stripeWebhookMiddleware");
const authMiddleware_1 = require("../middlewares/authMiddleware");
const router = express_1.default.Router();
// Protected routes (require authentication)
router.post("/create-checkout-session", authMiddleware_1.verifyToken, // Add token verification here
controllers_1.subscriptionController.createCheckoutSessionController);
router.get("/plans", authMiddleware_1.verifyToken, // Protect plans endpoint if needed
controllers_1.subscriptionController.getPlansController);
router.get("/balance/:userId", authMiddleware_1.verifyToken, // Protect balance endpoint
controllers_1.subscriptionController.getTokenBalanceController);
// Webhook route - MUST remain unprotected
router.post("/webhook", express_1.default.raw({ type: "application/json" }), // Must be first
stripeWebhookMiddleware_1.stripeWebhookMiddleware, controllers_1.subscriptionController.handleWebhookController);
exports.default = router;
