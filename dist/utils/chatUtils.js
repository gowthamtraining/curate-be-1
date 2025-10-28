"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveChatMessage = void 0;
const Chat_1 = require("../models/Chat");
const project_model_1 = require("../models/project.model");
function parseFileStringToJSON(input) {
    const files = {};
    const lines = input.split("\n");
    let currentPath = "";
    let buffer = [];
    for (const line of lines) {
        const match = line.match(/^\/\/\s+(.*)$/);
        if (match) {
            if (currentPath && buffer.length) {
                files[currentPath] = buffer.join("\n").trim();
                buffer = [];
            }
            currentPath = match[1].replace(/[^\x20-\x7E]/g, "").trim();
        }
        else {
            buffer.push(line);
        }
    }
    if (currentPath && buffer.length) {
        files[currentPath] = buffer.join("\n").trim();
    }
    return files;
}
const saveChatMessage = async (projectId, message, projectContent, changes, filesSummary) => {
    const existing = await Chat_1.Chat.findOne({ projectId });
    const existingproject = await project_model_1.ProjectModel.findById(projectId);
    const websitecontent = parseFileStringToJSON(projectContent);
    if (existingproject) {
        await project_model_1.ProjectModel.updateOne({ _id: projectId }, { websiteData: websitecontent });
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
    }
    else {
        await Chat_1.Chat.create({
            projectId,
            messages: [
                { ...message, time: new Date(), projectContent, changes, filesSummary },
            ],
        });
    }
};
exports.saveChatMessage = saveChatMessage;
