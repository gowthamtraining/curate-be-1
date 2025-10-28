"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const services_1 = require("../services");
const getProjectContentData = async (req, res) => {
    try {
        const { projectData, userId, projectId, chatData } = req.body || "A portfolio website";
        const websiteContent = await services_1.projectsService.generatePlanningData(projectData, userId, projectId, chatData);
        if (websiteContent.success) {
            res.status(200).json(websiteContent);
        }
        else {
            res.status(400).json({
                success: false,
                message: websiteContent.message || "Content generation failed",
            });
        }
    }
    catch (error) {
        console.error("getProjectContentData error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to fetch data",
            error: error.message || "Unknown server error",
        });
    }
};
const createProjectController = async (req, res) => {
    try {
        const projectData = req.body;
        const result = await services_1.projectsService.createProject(projectData);
        if (result.success) {
            return res.status(201).json(result);
        }
        else {
            return res.status(400).json(result);
        }
    }
    catch (error) {
        console.error("Create projetc controller error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal Server Error",
        });
    }
};
const updateContentController = async (req, res) => {
    try {
        const { userId, projectId, description, chatData } = req.body;
        console.log(req.body, "req.body");
        if (!userId || !projectId || description === undefined) {
            return res.status(400).json({
                success: false,
                message: "Missing required fields: userId, projectId, or description.",
            });
        }
        const newContentResponse = await services_1.projectsService.updatePlanningData(userId, projectId, description, chatData);
        console.log(newContentResponse, "newContentResponse");
        return res.status(200).json(newContentResponse);
    }
    catch (error) {
        console.error("Error in updateContentController:", error);
        return res.status(500).json({
            success: false,
            message: "Internal Server Error",
        });
    }
};
const getChatHistoryController = async (req, res) => {
    try {
        const { projectId } = req.params;
        if (!projectId) {
            res.status(400).json({
                success: false,
                message: "Missing projectId in request parameters.",
            });
            return;
        }
        const result = await services_1.projectsService.getChatHistory(projectId);
        if (result.success) {
            res.status(200).json(result);
        }
        else {
            res.status(404).json(result);
        }
    }
    catch (error) {
        console.error("Controller error fetching chat history:", error);
        res.status(500).json({
            success: false,
            message: error.message || "Internal server error while fetching chat history.",
        });
    }
};
const getProjectDataController = async (req, res) => {
    try {
        const { projectId } = req.params;
        if (!projectId) {
            return res.status(400).json({
                success: false,
                message: "Project ID is required.",
            });
        }
        const result = await services_1.projectsService.getProjectData(projectId);
        return res.status(result.success ? 200 : 404).json(result);
    }
    catch (error) {
        console.error("Controller error fetching project data:", error);
        return res.status(500).json({
            success: false,
            message: error?.message || "Internal server error.",
        });
    }
};
const getAllProjectsController = async (req, res) => {
    try {
        const { userId } = req.params;
        if (!userId) {
            return res.status(400).json({
                success: false,
                message: "Missing userId in request parameters.",
            });
        }
        const result = await services_1.projectsService.getAllProjects(userId);
        if (result.success) {
            return res.status(200).json(result);
        }
        else {
            return res.status(500).json(result);
        }
    }
    catch (error) {
        console.error("Unexpected error in getAllProjectsController:", error);
        return res.status(500).json({
            success: false,
            message: error instanceof Error
                ? error.message
                : "An unexpected error occurred while fetching projects.",
        });
    }
};
const saveEditorDataController = async (req, res) => {
    try {
        const { projectId, editorData } = req.body;
        // Input validation
        if (!projectId || typeof projectId !== "string") {
            res.status(400).json({
                success: false,
                message: "Missing or invalid projectId.",
            });
            return;
        }
        if (!editorData ||
            typeof editorData !== "object" ||
            Array.isArray(editorData)) {
            res.status(400).json({
                success: false,
                message: "Invalid or missing editorData.",
            });
            return;
        }
        // Call service logic
        const result = await services_1.projectsService.saveCodeEditorData(editorData, projectId);
        res.status(result.success ? 200 : 500).json(result);
    }
    catch (error) {
        console.error("Unexpected error in saveEditorDataController:", error);
        const message = error instanceof Error ? error.message : "Unexpected server error";
        res.status(500).json({
            success: false,
            message,
        });
    }
};
const deleteProjectController = async (req, res) => {
    const { id: projectId } = req.params;
    try {
        if (!projectId) {
            return res.status(400).json({
                success: false,
                message: "Project ID is required.",
            });
        }
        const result = await services_1.projectsService.deleteProject(projectId);
        return res.status(result.success ? 200 : 404).json(result);
    }
    catch (error) {
        console.error("Controller Error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
        });
    }
};
const getGitBranches = async (req, res) => {
    const { projectId } = req.params;
    const { githubUsername, githubAccessToken } = req.body;
    try {
        if (!projectId) {
            return res.status(400).json({
                success: false,
                message: "Project ID is required.",
            });
        }
        console.log("Fetching branches for project:", projectId);
        console.log("GitHub Username:", githubUsername);
        console.log("GitHub Access Token:", githubAccessToken);
        const result = await services_1.projectsService.getGitBranches(projectId, githubUsername, githubAccessToken);
        return res.status(200).json(result);
    }
    catch (error) {
        console.error("Controller Error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
        });
    }
};
exports.default = {
    getProjectContentData,
    createProjectController,
    updateContentController,
    getChatHistoryController,
    getProjectDataController,
    getAllProjectsController,
    saveEditorDataController,
    deleteProjectController,
    getGitBranches
};
