"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripeWebhookMiddleware = void 0;
const stripe_1 = __importDefault(require("stripe"));
const stripe = new stripe_1.default(process.env.STRIPE_SECRET_KEY, {
    apiVersion: "2025-06-30.basil",
    typescript: true,
});
const stripeWebhookMiddleware = (req, res, next) => {
    const sig = req.headers["stripe-signature"];
    if (!sig) {
        console.error("Missing Stripe signature");
        res.status(400).send("Missing Stripe signature");
        return;
    }
    try {
        const event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET || "");
        // Attach the event to the request object for use in the controller
        req.stripeEvent = event;
        next();
    }
    catch (err) {
        console.error(`Webhook signature verification failed: ${err.message}`);
        res.status(400).send(`Webhook Error: ${err.message}`);
    }
};
exports.stripeWebhookMiddleware = stripeWebhookMiddleware;
