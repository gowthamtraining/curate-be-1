"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const subscription_service_1 = require("../services/subscription.service");
const token_service_1 = require("../services/token.service");
const createCheckoutSessionController = async (req, res) => {
    try {
        const { userId, planId } = req.body;
        if (!userId || !planId) {
            return res.status(400).json({
                success: false,
                message: "userId and planId are required",
            });
        }
        const sessionUrl = await (0, subscription_service_1.createCheckoutSession)(userId, planId);
        res.status(200).json({
            success: true,
            url: sessionUrl,
        });
    }
    catch (error) {
        console.error("Error creating checkout session:", error);
        res.status(500).json({
            success: false,
            message: error.message || "Failed to create checkout session",
        });
    }
};
const handleWebhookController = async (req, res) => {
    try {
        const sig = req.headers["stripe-signature"];
        const payload = req.body;
        const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET || "";
        await (0, subscription_service_1.handleWebhookEvent)(payload, sig, endpointSecret);
        res.status(200).json({ received: true });
    }
    catch (error) {
        console.error("Error handling webhook:", error);
        res.status(400).json({
            success: false,
            message: error.message || "Webhook error",
        });
    }
};
const getPlansController = async (req, res) => {
    try {
        const plans = (0, subscription_service_1.getPlans)();
        res.status(200).json(plans);
    }
    catch (error) {
        console.error("Error getting plans:", error);
        res.status(500).json({
            success: false,
            message: error.message || "Failed to get plans",
        });
    }
};
const getTokenBalanceController = async (req, res) => {
    try {
        const { userId } = req.params;
        if (!userId) {
            return res.status(400).json({
                success: false,
                message: "userId is required",
            });
        }
        const balance = await (0, token_service_1.getTokenBalance)(userId);
        res.status(200).json({
            success: true,
            balance,
        });
    }
    catch (error) {
        console.error("Error getting token balance:", error);
        res.status(500).json({
            success: false,
            message: error.message || "Failed to get token balance",
        });
    }
};
exports.default = {
    createCheckoutSessionController,
    getTokenBalanceController,
    handleWebhookController,
    getPlansController,
};
