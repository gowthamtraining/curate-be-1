import { Request, Response } from "express";
import { Chat } from "../models/Chat";
import { ProjectModel } from "../models/project.model";
import { generateFullProjectStream } from "../utils/geminiGenerator";

// ---------- Types ----------
interface PageComponent {
  type: string;
  props?: Record<string, any>;
  children?: PageComponent[];
}

interface PageDefinition {
  id: string;
  pageName: string;
  description?: string;
  comments?: string;
  components?: PageComponent[];
}

interface PlanningData {
  sitemap: { pageName: string; id: string }[];
  pagePurpose: Record<string, { description: string; comments: string }>;
  wireframe: Record<string, { components: PageComponent[] }>;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

// ---------- Helper: Restructure Pages ----------
function restructurePages(pages: PageDefinition[] = []): PlanningData {
  const sitemap: PlanningData["sitemap"] = [];
  const pagePurpose: PlanningData["pagePurpose"] = {};
  const wireframe: PlanningData["wireframe"] = {};

  pages.forEach((page) => {
    sitemap.push({ pageName: page.pageName, id: page.id });

    pagePurpose[page.pageName] = {
      description: page.description || "",
      comments: page.comments || "",
    };

    wireframe[page.pageName] = {
      components: page.components || [],
    };
  });

  return { sitemap, pagePurpose, wireframe };
}

// ---------- Controller: Generate Project with Streaming ----------
export const handleGenerate = async (
  req: Request,
  res: Response
): Promise<void> => {
  const { userId, projectId, prompt } = req.body;

  if (!projectId || !prompt) {
    res.status(400).json({ error: "Missing projectId or prompt" });
    return;
  }

  // Set headers for Server-Sent Events
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.flushHeaders();

  try {
    const chat = await Chat.findOne({ projectId });
    const previousMessages: ChatMessage[] =
      chat?.messages?.map((m: any) => ({
        role: m.from === "ai" ? "assistant" : "user",
        content: m.projectContent,
      })) || [];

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
    };

    const sitemap = planningDoc?.sitemap || "no sitemap found";

    // Send initial response to establish connection
    res.write(
      `data: ${JSON.stringify({
        status: "connected",
        message: "Starting generation...",
      })}\n\n`
    );

    let finalAiMessage = "";
    let finalProjectContent = "";
    let finalServerUrl = "";
    const fileSummaries: { file: string; diff: "Generated" | "Edited" }[] = [];

    // Process the stream
    for await (const chunk of generateFullProjectStream(
      userId,
      prompt,
      projectId,
      previousMessages,
      sitemap,
      projectData
    )) {
      const data = JSON.parse(chunk);

      // Send chunk to client
      res.write(`data: ${JSON.stringify(data)}\n\n`);

      // Collect final data
      if (data.status === "file_completed") {
        fileSummaries.push({
          file: data.file,
          diff: data.isUpdate ? "Edited" : "Generated",
        });
      } else if (data.status === "complete") {
        finalAiMessage = data.message;
        finalServerUrl = data.serverUrl;
        finalProjectContent = "Streaming content completed"; // Since we're streaming, we don't have the full content
      } else if (data.status === "error") {
        throw new Error(data.message);
      }
    }

    // Send final completion message
    res.write(
      `data: ${JSON.stringify({
        status: "finished",
        message: "Generation completed",
      })}\n\n`
    );
    res.end();
  } catch (err) {
    console.error("Stream error:", err);
    res.write(
      `data: ${JSON.stringify({
        status: "error",
        message: (err as Error).message,
      })}\n\n`
    );
    res.end();
  }
};

// ---------- Controller: Get Chat History ----------
export const getChatHistory = async (
  req: Request,
  res: Response
): Promise<void> => {
  const { projectId } = req.params;
  const chat = await Chat.findOne({ projectId });

  // if (!chat) {
  //   res.status(404).json({ error: "Not found" });
  //   return;
  // }

  res.status(200).json({ messages: chat?.messages ?? [] });
};
