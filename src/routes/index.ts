import express from "express";
import authRoutes from "./auth.routes";
import projectRoutes from "./projects.routes";
import subscriptionRoutes from "./subscription.routes";
import { formatUptime, getFormattedTimestamp } from "../utils/global";
import { verifyToken } from "../middlewares/authMiddleware";
import DeployRoutes from "./deployment.routes";
import { generateWebsite } from "../utils/websiteGenerator";
import { randomUUID } from "node:crypto";
import { ProjectModel } from "../models/project.model";
import { Chat } from "../models/Chat";
// import r from "./cms.route";
interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}
const router = express.Router();

// Health check route
router.get("/health-check", (req, res) => {
  const uptime = process.uptime();
  const timestamp = getFormattedTimestamp();

  res.status(200).json({
    message: "API is working.",
    uptime: formatUptime(uptime),
    timestamp,
  });
});

// Auth routes
router.use("/auth", authRoutes);

// Protected routes
router.use("/projects", verifyToken, projectRoutes);
router.post("/websitegeneration", async (req, res) => {
  const { userId, projectId, prompt,isUpdateCall=false} = req.body || {};

  if (!projectId || !prompt) {
    res.status(400).json({ error: "Missing projectId or prompt" });
    return;
  }
  console.log(isUpdateCall,"isUpdateCall")
  // SSE headers (consistent with your first snippet)
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("Access-Control-Allow-Origin", "*");
  (res as any).flushHeaders?.();

  try {
    // previous messages (unchanged logic from your first block)
    const chat = await Chat.findOne({ projectId });
    const lastMsg = Array.isArray(chat?.messages) && chat.messages.length
  ? chat.messages[chat.messages.length - 1]
  : null;
    const prevProjectContent: string = lastMsg?.projectContent || "";

    // planningDoc → projectData (your exact fields)
    const planningDoc = await ProjectModel.findById(projectId);
    const projectData = {
      businessName: planningDoc?.businessName || "",
      websiteDescription: planningDoc?.websiteDescription || "",
      targetAudience: planningDoc?.targetAudience || "",
      primaryAction: planningDoc?.primaryAction || [],
      mainGoal: planningDoc?.mainGoal || [],
      pages: planningDoc?.pages || [],
      businessType: planningDoc?.businessType || "",
      voiceTone: planningDoc?.voiceTone || "",
      websiteType: planningDoc?.websiteType || "",
      sellingProducts: planningDoc?.sellingProducts || false,
      typography: planningDoc?.typography || "",
      brandColors: planningDoc?.brandColors || {},
      specialEffects: planningDoc?.specialEffects || [],
      sitemap: planningDoc?.sitemap || "no sitemap found",
    };

    // open stream
    res.write(
      `data: ${JSON.stringify({
        status: "connected",
        message: "Starting generation...",
      })}\n\n`
    );

    let finalServerUrl = "";
    const fileSummaries: { file: string; diff: "Generated" | "Edited" }[] = [];

    // STREAM from websiteGenerator (not gemini)
    for await (const chunk of generateWebsite({
      userTask: prompt,
      projectId,
      projectData,      // <- important: use projectData to drive generation
      bucketName: process.env.S3_TEMP_BUCKET_NAME,         // optional
      totalTimeoutMs: 1000,
      isUpdateCall,
      prevProjectContent // optional
    })) {
      // pass-through NDJSON events to client
      res.write(`data: ${chunk}\n\n`);

      // collect summaries (optional)
      try {
        const data = JSON.parse(chunk);
        if (data?.status === "file_completed") {
          fileSummaries.push({
            file: data.file,
            diff: data.isUpdate ? "Edited" : "Generated",
          });
        } else if (data?.status === "complete") {
          finalServerUrl = data.serverUrl || "";
        } else if (data?.status === "error") {
          throw new Error(data.message || "Generation error");
        }
      } catch {
        // ignore non-JSON or partial lines
      }
    }

    // final event
    res.write(
      `data: ${JSON.stringify({
        status: "finished",
        message: "Generation completed",
        serverUrl: finalServerUrl,
        files: fileSummaries,
      })}\n\n`
    );
    res.end();
  } catch (err) {
    console.error("Stream error:", err);
    res.write(
      `data: ${JSON.stringify({
        status: "error",
        message: (err as Error)?.message || String(err),
      })}\n\n`
    );
    res.end();
  }
});
// router.use("/api/cms", express.json({ limit: "2mb" }), r);

router.use("/subscription", subscriptionRoutes);
router.use("/deploy", DeployRoutes)

export default router;
