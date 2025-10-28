"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getTokenBalance = exports.addTokens = exports.deductTokens = void 0;
// services/token.service.ts
const user_model_1 = require("../models/user.model");
const deductTokens = async (userId, tokensToDeduct) => {
    const user = await user_model_1.UserModel.findById(userId);
    if (!user)
        throw new Error("User not found");
    if (user.tokenBalance <= 0) {
        return false; // No tokens at all, block the request
    }
    // If user doesn't have enough tokens, set balance to 0
    if (user.tokenBalance < tokensToDeduct) {
        user.tokenBalance = 0;
    }
    else {
        user.tokenBalance -= tokensToDeduct;
    }
    await user.save();
    return true;
};
exports.deductTokens = deductTokens;
const addTokens = async (userId, tokensToAdd) => {
    const user = await user_model_1.UserModel.findById(userId);
    if (!user)
        throw new Error("User not found");
    user.tokenBalance += tokensToAdd;
    await user.save();
};
exports.addTokens = addTokens;
const getTokenBalance = async (userId) => {
    const user = await user_model_1.UserModel.findById(userId);
    if (!user)
        throw new Error("User not found");
    return user.tokenBalance;
};
exports.getTokenBalance = getTokenBalance;
