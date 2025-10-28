"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Chat = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const changesSchema = new mongoose_1.default.Schema({
    file: {
        type: String,
    },
    diff: {
        type: String,
    },
});
const MessageSchema = new mongoose_1.default.Schema({
    role: {
        type: String,
        enum: ["user", "assistant"],
        required: true,
    },
    filesSummary: [changesSchema],
    changes: [changesSchema],
    content: {
        type: String,
        required: true,
    },
    deployedDomainUrl: String,
    deployedCurateUrl: String,
    projectContent: String,
    time: {
        type: Date,
        default: Date.now,
    },
});
const ChatSchema = new mongoose_1.default.Schema({
    projectId: {
        type: String,
        required: true,
        unique: true,
    },
    messages: [MessageSchema],
});
exports.Chat = mongoose_1.default.model("Chat", ChatSchema);
