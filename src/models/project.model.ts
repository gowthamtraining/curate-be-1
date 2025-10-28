import mongoose, { model, Schema } from "mongoose";

const projectModelSchema = new Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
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
    status: { type: String },
    specialEffects: [{ type: String }],
    designType: { type: String },
    pages: [{ type: String, required: true }],
    websiteContent: { type: Object },
    websiteData: { type: Object },
    // 👇 NEW: flexible CMS store (pages, collections, assets manifests, etc.)
    cmsData: { type: Schema.Types.Mixed, default: {} },

    sitemap: { type: String },
    s3Url: { type: String, default: "" },
    cloudfrontUrl: { type: String, default: "" },
    deployedDomainUrl: { type: String, default: "" },
    deployedCurateUrl: { type: String, default: "" },
  },
  { timestamps: true }
);

export const ProjectModel = model("Projects", projectModelSchema);
