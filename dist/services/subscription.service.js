"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getPlans = exports.handleWebhookEvent = exports.createCheckoutSession = void 0;
// services/subscription.service.ts
const stripe_1 = __importDefault(require("stripe"));
const user_model_1 = require("../models/user.model");
const token_service_1 = require("./token.service");
const stripe = new stripe_1.default(process.env.STRIPE_SECRET_KEY || "", {
    apiVersion: "2025-06-30.basil",
    typescript: true,
});
// Define your subscription plans
const PLANS = {
    basic: {
        id: "basic",
        name: "Basic Plan",
        monthlyTokens: 10000,
        price: 9.99,
        stripePriceId: process.env.STRIPE_BASIC_PLAN_PRICE_ID || "",
    },
    pro: {
        id: "pro",
        name: "Pro Plan",
        monthlyTokens: 50000,
        price: 29.99,
        stripePriceId: process.env.STRIPE_PRO_PLAN_PRICE_ID || "",
    },
    enterprise: {
        id: "enterprise",
        name: "Enterprise Plan",
        monthlyTokens: 200000,
        price: 99.99,
        stripePriceId: process.env.STRIPE_ENTERPRISE_PLAN_PRICE_ID || "",
    },
};
const createCheckoutSession = async (userId, planId) => {
    const plan = PLANS[planId];
    if (!plan)
        throw new Error("Invalid plan ID");
    let user = await user_model_1.UserModel.findById(userId);
    if (!user)
        throw new Error("User not found");
    let customerId = user.stripeCustomerId;
    if (!customerId) {
        const customer = await stripe.customers.create({
            email: user.email,
            metadata: { userId: userId.toString() },
        });
        customerId = customer.id;
        user.stripeCustomerId = customerId;
        await user.save();
    }
    const session = await stripe.checkout.sessions.create({
        payment_method_types: ["card"],
        line_items: [
            {
                price: plan.stripePriceId,
                quantity: 1,
            },
        ],
        mode: "subscription",
        customer: customerId,
        success_url: `${process.env.FRONTEND_URL}/subscription/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.FRONTEND_URL}/subscription/canceled`,
        metadata: {
            userId: userId.toString(),
            planId: plan.id,
        },
    });
    return session.url || "";
};
exports.createCheckoutSession = createCheckoutSession;
const handleWebhookEvent = async (payload, sig, endpointSecret) => {
    let event;
    try {
        event = stripe.webhooks.constructEvent(payload, sig, endpointSecret);
    }
    catch (err) {
        throw new Error(`Webhook Error: ${err.message}`);
    }
    // Detailed logging for each event type
    switch (event.type) {
        case "checkout.session.completed":
            await handleCheckoutSessionCompleted(event.data.object);
            break;
        case "invoice.paid":
            await handleInvoicePaid(event.data.object);
            break;
        case "invoice.payment_failed":
            await handlePaymentFailed(event.data.object);
            break;
        case "customer.subscription.deleted":
            await handleSubscriptionDeleted(event.data.object);
            break;
        default:
            console.log(`⚡ Unhandled event type: ${event.type}`);
    }
};
exports.handleWebhookEvent = handleWebhookEvent;
const handleCheckoutSessionCompleted = async (session) => {
    const userId = session.metadata?.userId;
    const planId = session.metadata?.planId;
    if (!userId || !planId)
        return;
    const plan = PLANS[planId];
    if (!plan)
        return;
    const subscriptionId = session.subscription;
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    await user_model_1.UserModel.findByIdAndUpdate(userId, {
        subscription: {
            planId: plan.id,
            planName: plan.name,
            monthlyTokens: plan.monthlyTokens,
            price: plan.price,
            status: "active",
            currentPeriodEnd: new Date(subscription.items.data[0].current_period_end * 1000),
            stripeSubscriptionId: subscription.id,
            stripeCustomerId: session.customer,
        },
    });
    await (0, token_service_1.addTokens)(userId, plan.monthlyTokens);
};
const handleInvoicePaid = async (invoice) => {
    const subscriptionId = invoice.lines.data[0].subscription;
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    console.log("subscription======>", subscription);
    const customerId = invoice.customer;
    const user = await user_model_1.UserModel.findOne({ stripeCustomerId: customerId });
    if (!user || !user.subscription)
        return;
    user.subscription.currentPeriodEnd = new Date(subscription.items.data[0].current_period_end * 1000);
    await user.save();
    await (0, token_service_1.addTokens)(user._id.toString(), user.subscription.monthlyTokens);
};
const handlePaymentFailed = async (invoice) => {
    const customerId = invoice.customer;
    await user_model_1.UserModel.findOneAndUpdate({ stripeCustomerId: customerId, "subscription.status": "active" }, { "subscription.status": "expired" });
};
const handleSubscriptionDeleted = async (subscription) => {
    const customerId = subscription.customer;
    await user_model_1.UserModel.findOneAndUpdate({
        stripeCustomerId: customerId,
        "subscription.stripeSubscriptionId": subscription.id,
    }, { "subscription.status": "canceled" });
};
const getPlans = () => {
    return Object.values(PLANS).map((plan) => ({
        id: plan.id,
        name: plan.name,
        monthlyTokens: plan.monthlyTokens,
        price: plan.price,
    }));
};
exports.getPlans = getPlans;
