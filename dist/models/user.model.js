"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.UserModel = void 0;
// models/user.model.ts
const mongoose_1 = require("mongoose");
const subscriptionSchema = new mongoose_1.Schema({
    planId: { type: String, required: true },
    planName: { type: String, required: true },
    monthlyTokens: { type: Number, required: true },
    price: { type: Number, required: true },
    status: {
        type: String,
        required: true,
        enum: ["active", "canceled", "expired"],
        default: "active"
    },
    currentPeriodEnd: { type: Date, required: true },
    stripeSubscriptionId: { type: String },
    stripeCustomerId: { type: String }
});
const userSchema = new mongoose_1.Schema({
    userName: { type: String, required: true },
    email: { type: String, required: false },
    password: { type: String, required: false },
    verified: { type: Boolean, require: true },
    githubId: { type: String, default: "" },
    avatar: { type: String, default: "" },
    githubUsername: { type: String, default: "" },
    isGithubConnected: { type: Boolean, default: false },
    isPureGithubAccount: { type: Boolean, default: false },
    githubAccessToken: { type: String },
    tokenBalance: { type: Number, default: 5000 },
    subscription: { type: subscriptionSchema },
    stripeCustomerId: { type: String }
}, { timestamps: true });
exports.UserModel = (0, mongoose_1.model)("Users", userSchema);
