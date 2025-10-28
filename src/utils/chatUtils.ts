import { Chat } from "../models/Chat";
import { ProjectModel } from "../models/project.model";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}
function parseFileStringToJSON(input: string): Record<string, string> {
  const files: Record<string, string> = {};
  const lines = input.split("\n");
  let currentPath = "";
  let buffer: string[] = [];

  for (const line of lines) {
    const match = line.match(/^\/\/\s+(.*)$/);
    if (match) {
      if (currentPath && buffer.length) {
        files[currentPath] = buffer.join("\n").trim();
        buffer = [];
      }
      currentPath = match[1].replace(/[^\x20-\x7E]/g, "").trim();
    } else {
      buffer.push(line);
    }
  }

  if (currentPath && buffer.length) {
    files[currentPath] = buffer.join("\n").trim();
  }

  return files;
}

export const saveChatMessage = async (
  projectId: string,
  message: ChatMessage,
  projectContent: string,
  changes: { file: string; diff: string }[],
  filesSummary: { file: string; diff: string }[]
) => {
  const existing = await Chat.findOne({ projectId });
  const existingproject = await ProjectModel.findById(projectId);
  const websitecontent = parseFileStringToJSON(projectContent);
  if (existingproject) {
    await ProjectModel.updateOne(
      { _id: projectId },
      { websiteData: websitecontent,status:"Draft" }
    );
  }
  if (existing) {
    existing.messages.push({
      ...message,
      time: new Date(),
      projectContent,
      changes,
      filesSummary,
    });
    await existing.save();
  } else {
    await Chat.create({
      projectId,
      messages: [
        { ...message, time: new Date(), projectContent, changes, filesSummary },
      ],
    });
  }
};
