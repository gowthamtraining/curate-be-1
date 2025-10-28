"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectModel = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const projectModelSchema = new mongoose_1.Schema({
    // This is the old
    // userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    // businessName: { type: String, required: true },
    // businessType: { type: String },
    // websiteDescription: { type: String, required: true },
    // websiteService: { type: Array, required: true },
    // businessLocation: { type: String, required: true },
    // targetAudience: { type: String, required: true },
    // voiceTone: { type: String, required: true },
    // websiteContent: { type: Object },
    // websiteData: { type: Object },
    // sitemap: { type: String },
    // theme: { type: String, required: true },
    // cloudfrontUrl: { type: String, default: "" },
    // This is the new
    userId: { type: mongoose_1.default.Schema.Types.ObjectId, required: true },
    businessName: { type: String, required: true },
    businessType: { type: String, required: true },
    websiteDescription: { type: String, required: true },
    voiceTone: [{ type: String }],
    mainGoal: { type: String, required: true },
    targetAudience: { type: String, required: true },
    primaryAction: { type: String },
    websiteType: { type: String, required: true },
    sellingProducts: { type: String },
    multiLanguage: { type: String },
    logo: { type: String },
    typography: { type: String },
    brandColors: {
        primary: { type: String },
        secondary: { type: String },
    },
    specialEffects: [{ type: String }],
    designType: { type: String },
    pages: [{ type: String, required: true }],
    websiteContent: { type: Object },
    websiteData: { type: Object },
    sitemap: { type: String },
    s3Url: { type: String, default: "" },
    cloudfrontUrl: { type: String, default: "" },
    deployedDomainUrl: { type: String, default: "" },
    deployedCurateUrl: { type: String, default: "" }
}, { timestamps: true });
exports.ProjectModel = (0, mongoose_1.model)("Projects", projectModelSchema);
