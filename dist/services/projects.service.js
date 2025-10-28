"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getGitBranches = exports.generateWebsiteContent = void 0;
const contentGenerationPrompt_1 = require("../prompts/contentGenerationPrompt");
const openai_1 = require("openai");
const generative_ai_1 = require("@google/generative-ai");
const sitemapGenerationPrompt_1 = require("../prompts/sitemapGenerationPrompt");
const chat_model_1 = __importDefault(require("../models/chat.model"));
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
const project_model_1 = require("../models/project.model");
const contentUpdationPrompt_1 = require("../prompts/contentUpdationPrompt");
const sitemapUpdationPrompt_1 = require("../prompts/sitemapUpdationPrompt");
const token_service_1 = require("./token.service");
const treeStyleSitemap_1 = require("../prompts/treeStyleSitemap");
const axios_1 = __importDefault(require("axios"));
const simple_git_1 = __importDefault(require("simple-git"));
const git = (0, simple_git_1.default)();
/**
 * Generates website content and sitemap based on a project description,
 * stores the content and chat history in the database, and updates the project document.
 *
 * @async
 * @function generateWebsiteContent
 *
 * @param {string} description - The user-provided description of the website to generate content for.
 * @param {string} userId - The ID of the user requesting content generation.
 * @param {string} projectId - The ID of the project for which content is being generated.
 *
 * @returns {Promise<{
 *   success: boolean;
 *   message: string;
 *   content?: object;
 * }>} A Promise that resolves to an object indicating success or failure:
 * - `success`: `true` if content and sitemap were created and stored.
 * - `message`: human-readable outcome.
 * - `content` (optional): generated website content with sitemap if successful.
 *
 * @example
 * const result = await generateWebsiteContent(
 *   "A modern portfolio site for a freelance web developer with sections for work, bio, and contact.",
 *   "64f0b8fbe2988a0012345678",  // userId
 *   "64f0c9a3e2988a0098765432"   // projectId
 * );
 *
 * if (result.success) {
 *   console.log("Generated content:", result.content);
 * } else {
 *   console.error("Generation failed:", result.message);
 * }
 */
const generateWebsiteContent = async (description, userId, projectId, chatData) => {
    try {
        // First check token balance
        const balance = await (0, token_service_1.getTokenBalance)(userId);
        if (balance <= 0) {
            return {
                success: false,
                message: "Insufficient token balance. Please subscribe to continue.",
            };
        }
        const prompt = (0, contentGenerationPrompt_1.contentGenerationPrompt)(description);
        const openai = new openai_1.OpenAI({
            apiKey: process.env.OPENAI_API_KEY,
        });
        // ----------- UNCOMMENT BELOW CODE GET RESPONSE FROM CHATGPT ----------- //
        const response = await openai.chat.completions.create({
            model: "gpt-4o-mini",
            messages: [{ role: "user", content: prompt }],
            temperature: 0,
        });
        const content = response.choices[0].message.content || "";
        const parsed = JSON.parse(content);
        console.log(parsed);
        // ----------- COMMENT THIS IN PROD ----------- //
        // const parsed: WebsiteContentType = demoWebsiteContent();
        // const response = { usage: 0 };
        // -------------------------------------------- //
        // Deduct tokens based on actual usage
        const tokensUsed = response.usage?.total_tokens || 0;
        const hasSufficientTokens = await (0, token_service_1.deductTokens)(userId, tokensUsed);
        if (!hasSufficientTokens) {
            return {
                success: false,
                message: "Insufficient token balance for this operation. Please subscribe to continue.",
            };
        }
        const sitemap = await generateSiteMap(parsed);
        if (sitemap.success) {
            const assistantChatObject = {
                role: "assistant",
                content: "I have created a website structure. You can review it using panel on the right side of the screen. What would you like to do further?",
                tokenUsage: response.usage,
                time: new Date(),
            };
            const newChatData = new chat_model_1.default({
                userId,
                projectId,
                chatData: [...chatData, assistantChatObject],
            });
            const chatSaveResponse = await newChatData.save();
            const updateProject = await project_model_1.ProjectModel.updateOne({
                _id: projectId,
            }, { websiteContent: parsed, sitemap: sitemap.sitemap });
            return {
                success: true,
                message: "Content and Sitemap created successfully",
                content: { ...parsed, sitemap: sitemap.sitemap },
            };
        }
        else {
            return {
                success: false,
                message: "Error generating sitemap.",
            };
        }
    }
    catch (error) {
        console.error("Error generating website content:", error);
        return {
            success: false,
            message: error.message || "Unknown error occurred",
        };
    }
};
exports.generateWebsiteContent = generateWebsiteContent;
/**
 * Generates an HTML wireframe (sitemap) for a website based on structured content using the Google Gemini API.
 *
 * @async
 * @function
 * @param {WebsiteContentType} content - The structured JSON content representing the website layout and design.
 * @returns {Promise<{success: boolean, message: string, sitemap?: string}>}
 * An object containing:
 * - `success`: Indicates if the sitemap was generated successfully.
 * - `message`: A status message or error description.
 * - `sitemap`: The cleaned HTML output of the sitemap (if successful).
 *
 * @example
 * const content = {
 *   websiteDescription: "Portfolio site",
 *   pages: [{ pageName: "Home", sections: [...] }]
 * };
 * const result = await generateSiteMap(content);
 * if (result.success) {
 *   console.log(result.sitemap);
 * }
 */
const generateSiteMap = async (content) => {
    try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey)
            throw new Error("GEMINI_API_KEY not found in environment variables.");
        const ai = new generative_ai_1.GoogleGenerativeAI(apiKey);
        const prompt = (0, sitemapGenerationPrompt_1.sitemapGenerationPrompt)(content);
        const model = ai.getGenerativeModel({ model: "gemini-2.5-flash" });
        // ----------- UNCOMMENT BELOW TO GET REAL RESPONSE FROM GEMINI ----------- //
        const result = await model.generateContent(prompt);
        const response = await result.response;
        const output = response.text();
        const cleanedOutput = output
            .trim()
            .replace(/^```[\w]*\n?/, "")
            .replace(/```$/, "");
        // const cleanedOutput = websiteSitemap();
        return {
            success: true,
            message: "Sitemap generated successfully",
            sitemap: cleanedOutput,
        };
    }
    catch (error) {
        console.error("Error generating sitemap:", error);
        return {
            success: false,
            message: error.message || "Unknown error occurred",
        };
    }
};
/**
 * Creates and saves a new project in the database.
 *
 * @async
 * @function createProject
 * @param {ProjectType} projectData - The project details to be stored.
 * @returns {Promise<{ success: boolean; message: string; id?: string }>} Result of the operation:
 * - `success`: true if the project was created.
 * - `message`: description of the outcome.
 * - `id`: ID of the newly created project if successful.
 *
 * @example
 * const response = await createProject({
 *   userId: "60f7b6e5a4b9c500174f5a2b",
 *   businessName: "Jayur Web Solutions",
 *   businessType: "Freelancer",
 *   websiteDescription: "A modern portfolio for a web developer.",
 *   websiteService: "Portfolio, Resume, Contact",
 *   businessLocation: "Ahmedabad, India",
 *   targetAudience: "Recruiters and agencies",
 *   voiceTone: "Professional and friendly"
 * });
 *
 * if (response.success) {
 *   console.log("Project ID:", response.id);
 * } else {
 *   console.error("Error:", response.message);
 * }
 */
const createProject = async (projectData) => {
    try {
        const project = new project_model_1.ProjectModel(projectData);
        const savedProject = await project.save();
        return {
            success: true,
            message: "Project successfully created.",
            id: savedProject._id.toString(),
        };
    }
    catch (error) {
        console.error("Error creating project:", error);
        let errorMessage = "Unknown error occurred";
        if (error instanceof Error) {
            errorMessage = error.message;
        }
        else if (typeof error === "string") {
            errorMessage = error;
        }
        return {
            success: false,
            message: errorMessage,
        };
    }
};
/**
 * Updates the content and sitemap of a website project using OpenAI and Gemini models.
 *
 * @param {string} userId - The ID of the user requesting the update.
 * @param {string} projectId - The ID of the project whose content needs to be updated.
 * @param {string} description - The user-provided description or instruction for content modification.
 *
 * @returns {Promise<{
 *   success: boolean;
 *   message: string;
 *   content?: object;
 * }>} A promise resolving to the update result including updated content and sitemap if successful.
 *
 * The function performs the following steps:
 * 1. Fetches existing project content from MongoDB.
 * 2. Calls OpenAI with a content update prompt to generate new website content.
 * 3. Uses Gemini to regenerate the sitemap based on the new content.
 * 4. Saves chat history into the chat model with updated `chatData` array.
 * 5. Updates the project’s `websiteContent` and `sitemap` in the database.
 * 6. Returns the new content and sitemap.
 */
const updateContent = async (userId, projectId, description, chatData) => {
    try {
        const balance = await (0, token_service_1.getTokenBalance)(userId);
        if (balance < 100) {
            // Minimum threshold
            return {
                success: false,
                message: "Insufficient token balance. Please subscribe to continue.",
            };
        }
        // Step 1: Fetch existing project content
        const existingProject = await project_model_1.ProjectModel.findOne({ _id: projectId }, { _id: 0, websiteContent: 1, sitemap: 1 }).lean();
        if (!existingProject) {
            throw new Error("Project not found.");
        }
        const currentContent = existingProject.websiteContent;
        // Step 2: Prepare prompt and call OpenAI
        const prompt = (0, contentUpdationPrompt_1.contentUpdatePrompt)(description, currentContent);
        const openai = new openai_1.OpenAI({
            apiKey: process.env.OPENAI_API_KEY,
        });
        const response = await openai.chat.completions.create({
            model: "gpt-4o-mini",
            messages: [{ role: "user", content: prompt }],
            temperature: 0,
        });
        const tokensUsed = response.usage?.total_tokens || 0;
        const hasSufficientTokens = await (0, token_service_1.deductTokens)(userId, tokensUsed);
        if (!hasSufficientTokens) {
            return {
                success: false,
                message: "Insufficient token balance for this operation. Please subscribe to continue.",
            };
        }
        const contentText = response.choices[0]?.message?.content ?? "";
        if (!contentText)
            throw new Error("Empty response from OpenAI.");
        let parsedContent;
        try {
            parsedContent = JSON.parse(contentText);
        }
        catch {
            throw new Error("Failed to parse OpenAI content.");
        }
        // Step 3: Generate updated sitemap using Gemini
        const sitemapPrompt = (0, sitemapUpdationPrompt_1.sitemapUpdationPrompt)(parsedContent, existingProject.sitemap || "");
        const geminiApiKey = process.env.GEMINI_API_KEY;
        if (!geminiApiKey) {
            throw new Error("GEMINI_API_KEY is missing in environment variables.");
        }
        const gemini = new generative_ai_1.GoogleGenerativeAI(geminiApiKey);
        const geminiModel = gemini.getGenerativeModel({
            model: "gemini-2.5-flash",
        });
        const result = await geminiModel.generateContent(sitemapPrompt);
        const responseText = (await result.response).text();
        const cleanedSitemap = responseText
            .trim()
            .replace(/^```[\w]*\n?/, "")
            .replace(/```$/, "");
        // Step 4: Save chat history
        await chat_model_1.default.updateOne({ userId, projectId }, [
            // Update selected option of previous assistant message
            {
                $set: {
                    chatData: {
                        $concatArrays: [
                            {
                                $slice: [
                                    "$chatData",
                                    { $subtract: [{ $size: "$chatData" }, 1] },
                                ],
                            },
                            [
                                {
                                    $mergeObjects: [
                                        {
                                            $arrayElemAt: [
                                                "$chatData",
                                                { $subtract: [{ $size: "$chatData" }, 1] },
                                            ],
                                        },
                                        { selected: "Edit Content" },
                                    ],
                                },
                            ],
                        ],
                    },
                },
            },
        ]);
        // Now push new data into chat
        await chat_model_1.default.updateOne({ userId, projectId }, {
            $push: {
                chatData: {
                    $each: [
                        ...chatData,
                        {
                            role: "assistant",
                            content: parsedContent.summary +
                                "\n What would you like to do further?",
                            tokenUsage: response.usage,
                            time: new Date(),
                        },
                    ],
                },
            },
        }, { upsert: true });
        // Step 5: Update project content
        await project_model_1.ProjectModel.updateOne({ _id: projectId }, {
            $set: {
                websiteContent: parsedContent,
                sitemap: cleanedSitemap,
            },
        });
        // Step 6: Return response
        return {
            success: true,
            message: "Content and sitemap updated successfully.",
            content: {
                ...parsedContent,
                sitemap: cleanedSitemap,
            },
        };
    }
    catch (error) {
        console.error("Error updating content:", error);
        return {
            success: false,
            message: error.message || "Unknown error occurred.",
        };
    }
};
/**
 * Fetches the chat history for a given project.
 *
 * @param {string} projectId - The ID of the project to fetch chat history for.
 * @returns {Promise<{
 *   success: boolean;
 *   message: string;
 *   chatHistory?: object | null;
 * }>} The result including success status, message, and optional chat history object.
 */
const getChatHistory = async (projectId) => {
    try {
        const chatHistory = await chat_model_1.default.findOne({ projectId }).lean();
        return {
            success: true,
            message: chatHistory
                ? "Chat history fetched successfully."
                : "No chat history found.",
            chatHistory: chatHistory ?? null,
        };
    }
    catch (error) {
        console.error("Error fetching chat history:", error);
        return {
            success: false,
            message: error.message || "Unknown error occurred while fetching chat history.",
        };
    }
};
/**
 * Fetches the project data for a given project ID from the database.
 *
 * @async
 * @function
 * @param {string} projectId - The ID of the project to retrieve.
 * @returns {Promise<{
 *   success: boolean,
 *   message: string,
 *   projectData?: object | null
 * }>} A promise that resolves to an object containing the success status, message, and optionally the project data.
 *
 * @example
 * const response = await getProjectData("60d21b4667d0d8992e610c85");
 * if (response.success) {
 *   console.log("Project:", response.projectData);
 * } else {
 *   console.error("Error:", response.message);
 * }
 */
const getProjectData = async (projectId) => {
    try {
        const projectData = await project_model_1.ProjectModel.findById(projectId).lean();
        if (!projectData) {
            return {
                success: false,
                message: "No project found with the given ID.",
                projectData: null,
            };
        }
        return {
            success: true,
            message: "Project data fetched successfully.",
            projectData,
        };
    }
    catch (error) {
        console.error("Error fetching project data:", error);
        return {
            success: false,
            message: error?.message ||
                "Failed to fetch project data due to an unknown error.",
        };
    }
};
/**
 * Fetches all projects for a given user, excluding large fields (`sitemap`, `websiteContent`).
 *
 * @param {string} userId - The ID of the user whose projects are to be fetched.
 * @returns {Promise<
 *   { success: true; message: string; projects: any[] } |
 *   { success: false; message: string }
 * >}
 * Returns a promise that resolves to an object indicating success or failure.
 *
 * - On success: `{ success: true, message, projects }`
 * - On failure: `{ success: false, message }`
 */
const getAllProjects = async (userId) => {
    try {
        const allProjects = await project_model_1.ProjectModel.find({ userId }, { sitemap: 0, websiteContent: 0 }).lean();
        return {
            success: true,
            message: "Projects fetched successfully.",
            projects: allProjects,
        };
    }
    catch (error) {
        console.error("Error fetching project data:", error);
        return {
            success: false,
            message: error?.message ||
                "Failed to fetch all projects due to an unknown error.",
        };
    }
};
/**
 * Saves code editor data to the project's `websiteData` field in the database.
 *
 * @param {Record<string, string>} editorData - An object where keys are filenames and values are file content.
 * @param {string} projectId - The unique ID of the project to update.
 * @returns {Promise<{ success: boolean; message: string }>} - A promise resolving to an object indicating success status and a message.
 *
 * @example
 * const result = await saveCodeEditorData({ "src/App.jsx": "code here" }, "projectId123");
 * if (result.success) {
 *   console.log(result.message);
 * }
 */
const saveCodeEditorData = async (editorData, projectId) => {
    try {
        const updateResponse = await project_model_1.ProjectModel.updateOne({ _id: projectId }, { websiteData: editorData });
        if (updateResponse.modifiedCount === 0) {
            return {
                success: false,
                message: "No changes were made. Project may not exist or data is identical.",
            };
        }
        return {
            success: true,
            message: "Saved successfully",
        };
    }
    catch (error) {
        console.error("Error Saving Code Editor data:", error);
        const message = error instanceof Error ? error.message : "Unknown error occurred";
        return {
            success: false,
            message,
        };
    }
};
/**
 * Deletes a project by its ID from the database.
 *
 * @param {string} projectId - The ID of the project to delete.
 * @returns {Promise<{ success: boolean, message: string }>}
 * An object indicating whether the deletion was successful and a related message.
 *
 * @example
 * const result = await deleteProject("64fdcbbb5c123abcde456789");
 * if (result.success) {
 *   console.log(result.message);
 * } else {
 *   console.error(result.message);
 * }
 */
const deleteProject = async (projectId) => {
    try {
        const { deletedCount } = await project_model_1.ProjectModel.deleteOne({ _id: projectId });
        return deletedCount === 1
            ? { success: true, message: "Project deleted successfully." }
            : { success: false, message: "No project found to delete." };
    }
    catch (error) {
        console.error("Error deleting project:", error);
        return {
            success: false,
            message: error?.message || "An unexpected error occurred.",
        };
    }
};
/**
 * Alternate function to use instead of "generateWebsiteContent()" function which uses OpenAi to generate website content
 * Generates website planning content using Google's Gemini API based on a user-provided description.
 *
 * This function performs the following:
 * - Checks user's token balance
 * - Uses Gemini to generate website content and wireframe
 * - Deducts tokens based on actual usage
 * - Saves assistant message to chat history
 * - Updates the project with generated content and sitemap
 *
 * @async
 * @function generatePlanningData
 *
 * @param {string} description - A textual description of the website/project provided by the user.
 * @param {string} userId - The ID of the user requesting the planning data.
 * @param {string} projectId - The ID of the project to which the content will be linked.
 * @param {Object[]} chatData - An array of previous chat messages, each with structure like `{ role, content, time?, tokenUsage? }`.
 *
 * @returns {Promise<{
 *   success: boolean,
 *   message: string,
 *   content?: object
 * }>} A Promise resolving to an object indicating success/failure, message, and optionally the generated content.
 *
 * @throws Will return a failure object if the user has insufficient tokens, the API key is missing,
 *         JSON response is invalid, or any other internal error occurs.
 *
 * @example
 * const result = await generatePlanningData(
 *   "A gym website with schedule, trainer bios, and pricing",
 *   "user123",
 *   "project456",
 *   previousChatMessages
 * );
 *
 * if (result.success) {
 *   console.log(result.content); // websiteContent + sitemap
 * } else {
 *   console.error(result.message);
 * }
 */
const generatePlanningData = async (projectData, userId, projectId, chatData) => {
    try {
        // Step 1: Check user token balance
        const balance = await (0, token_service_1.getTokenBalance)(userId);
        if (balance <= 0) {
            return {
                success: false,
                message: "Insufficient token balance. Please subscribe to continue.",
            };
        }
        // Step 2: Generate prompt and initialize Gemini
        console.log("projectData", projectData);
        const prompt = (0, treeStyleSitemap_1.treeStyleSitemap)(JSON.stringify(projectData, null, 2));
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            throw new Error("GEMINI_API_KEY is missing in environment variables.");
        }
        const ai = new generative_ai_1.GoogleGenerativeAI(apiKey);
        const model = ai.getGenerativeModel({ model: "gemini-2.5-pro" });
        // Step 3: Generate content
        const result = await model.generateContent(prompt);
        const response = result.response;
        const rawOutput = response.text();
        console.log("AI rawOutput:", rawOutput);
        // Not needed this in the new approach
        // // Step 4: Clean and parse the result
        // const cleanedOutput = rawOutput
        //   .trim()
        //   .replace(/^```[\w]*\n?/, "")
        //   .replace(/```$/, "");
        // let parsedOutput;
        // try {
        //   parsedOutput = JSON.parse(cleanedOutput);
        // } catch (parseError) {
        //   console.error("Failed to parse Gemini response:", cleanedOutput);
        //   throw new Error("Invalid JSON response from AI.");
        // }
        // const { wireframe, ...websiteContent } = parsedOutput;
        // Step 5: Deduct tokens based on actual usage
        const tokensUsed = response.usageMetadata?.totalTokenCount
            ? response.usageMetadata?.totalTokenCount / 10
            : 0;
        const hasSufficientTokens = await (0, token_service_1.deductTokens)(userId, tokensUsed);
        if (!hasSufficientTokens) {
            return {
                success: false,
                message: "Insufficient token balance for this operation. Please subscribe to continue.",
            };
        }
        // Step 6: Save chat history
        const assistantChatObject = {
            role: "assistant",
            content: "I have created a website's structured sitemap in a tree-style visual hierarchy. You can review it and proceed further with the next steps.",
            sitemap: rawOutput,
            tokenUsage: response.usageMetadata,
            time: new Date(),
        };
        await new chat_model_1.default({
            userId,
            projectId,
            chatData: [...chatData, assistantChatObject],
        }).save();
        // Step 7: Update project
        await project_model_1.ProjectModel.updateOne({ _id: projectId }, {
            sitemap: rawOutput,
            websiteContent: "NA",
        });
        return {
            success: true,
            message: "Content and sitemap created successfully.",
            content: { sitemap: rawOutput },
        };
    }
    catch (error) {
        console.error("generatePlanningData error:", error);
        return {
            success: false,
            message: error.message ||
                "Something went wrong during planning data generation.",
        };
    }
};
/**
 * Updates the website planning data (content and sitemap) for a given project using Gemini AI.
 *
 * This function performs the following:
 * 1. Validates the user's token balance.
 * 2. Fetches the existing project's website content and sitemap.
 * 3. Builds a prompt and sends it to the Gemini API.
 * 4. Parses and validates the AI response.
 * 5. Deducts tokens based on usage.
 * 6. Updates the chat history with user's messages and AI response.
 * 7. Saves the updated website content and sitemap back to the project.
 *
 * @param {string} userId - ID of the user performing the update.
 * @param {string} projectId - ID of the project whose planning data is being updated.
 * @param {string} description - The user’s request/description to modify the project.
 * @param {Array<Object>} chatData - New chat messages from the user to append to the chat history.
 *
 * @returns {Promise<{
 *   success: boolean,
 *   message: string,
 *   content?: object
 * }>} - Returns an object indicating success, a message, and optionally the updated content object.
 *
 * @throws Will throw if the Gemini API response is not valid JSON, if token deduction fails,
 *         or if any other step in the update process fails unexpectedly.
 *
 * @example
 * const result = await updatePlanningData(userId, projectId, "Add a blog section", [{ role: "user", content: "Add blog" }]);
 * if (result.success) {
 *   console.log("Updated content:", result.content);
 * } else {
 *   console.error("Update failed:", result.message);
 * }
 */
const updatePlanningData = async (userId, projectId, description, // It is the user request/prompt for sitemap update
chatData) => {
    try {
        // Step 1: Token Balance Check
        const balance = await (0, token_service_1.getTokenBalance)(userId);
        if (balance <= 0) {
            return {
                success: false,
                message: "Insufficient token balance. Please subscribe to continue.",
            };
        }
        // Step 2: Fetch Existing Project Data
        const projectData = await project_model_1.ProjectModel.findOne({ _id: projectId }, {
            _id: 0,
            businessName: 1,
            businessType: 1,
            websiteDescription: 1,
            voiceTone: 1,
            mainGoal: 1,
            targetAudience: 1,
            primaryAction: 1,
            websiteType: 1,
            sellingProducts: 1,
            multiLanguage: 1,
            logo: 1,
            typography: 1,
            brandColors: 1,
            specialEffects: 1,
            pages: 1,
            sitemap: 1,
        }).lean();
        if (!projectData) {
            return {
                success: false,
                message: "Project not found.",
            };
        }
        console.log("Existing projectData data:", projectData);
        console.log("Existing projectData.sitemap data:", projectData.sitemap);
        console.log("Existing description data:", description);
        // Step 3: Build Prompt and Get AI Response
        const prompt = (0, treeStyleSitemap_1.treeStyleSitemap)(JSON.stringify(projectData), projectData.sitemap || "", description);
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            throw new Error("GEMINI_API_KEY is missing in environment variables.");
        }
        const chatHistory = await chat_model_1.default.findOne({ projectId }).lean();
        const geminiHistory = chatHistory?.chatData.map((message) => {
            let role;
            // Determine the Gemini API role based on your custom role
            if (message.role === "user") {
                role = "user";
            }
            else if (message.role === "assistant") {
                role = "model"; // Gemini API uses "model" for AI responses
            }
            else {
                // Log a warning for unexpected roles and default to 'user'
                console.warn(`Unknown role '${message.role}' found. Defaulting to 'user'.`);
                role = "user";
            }
            // Ensure content exists and is converted to a string, then wrap it in the 'parts' array
            const contentText = typeof message.content === "string"
                ? message.content
                : String(message.content || "");
            return {
                role: role,
                parts: [{ text: contentText }],
            };
        });
        geminiHistory?.shift();
        const ai = new generative_ai_1.GoogleGenerativeAI(apiKey);
        const model = ai.getGenerativeModel({ model: "gemini-2.5-pro" });
        const chat = model.startChat({
            history: geminiHistory,
        });
        const result = await chat.sendMessage(prompt);
        const response = result.response;
        const rawText = response.text();
        console.log("AI rawText:", rawText);
        // Not needed this in the new approach
        // // Step 4: Clean + Parse Response
        // const cleanedOutput = rawText
        //   .trim()
        //   .replace(/^```[\w]*\n?/, "")
        //   .replace(/```$/, "");
        // let parsedContent: { wireframe: any; [key: string]: any };
        // try {
        //   parsedContent = JSON.parse(cleanedOutput);
        // } catch (e) {
        //   throw new Error("Failed to parse AI response as JSON.");
        // }
        // const { wireframe, ...updatedContent } = parsedContent;
        // Step 5: Token Deduction
        const tokenCount = response.usageMetadata?.totalTokenCount ?? 0;
        const cost = tokenCount / 10;
        const tokensDeducted = await (0, token_service_1.deductTokens)(userId, cost);
        if (!tokensDeducted) {
            return {
                success: false,
                message: "Token deduction failed. Please subscribe to continue.",
            };
        }
        // Step 6: Update Chat History
        await chat_model_1.default.updateOne({ userId, projectId }, [
            {
                $set: {
                    chatData: {
                        $concatArrays: [
                            {
                                $slice: [
                                    "$chatData",
                                    { $subtract: [{ $size: "$chatData" }, 1] },
                                ],
                            },
                            [
                                {
                                    $mergeObjects: [
                                        {
                                            $arrayElemAt: [
                                                "$chatData",
                                                { $subtract: [{ $size: "$chatData" }, 1] },
                                            ],
                                        },
                                        { selected: "Edit Content" },
                                    ],
                                },
                            ],
                        ],
                    },
                },
            },
        ]);
        // Append new chat messages
        await chat_model_1.default.updateOne({ userId, projectId }, {
            $push: {
                chatData: {
                    $each: [
                        ...chatData,
                        {
                            role: "assistant",
                            content: 
                            // updatedContent.summary +
                            "\nWhat would you like to do further?",
                            sitemap: rawText,
                            tokenUsage: response.usageMetadata,
                            time: new Date(),
                        },
                    ],
                },
            },
        }, { upsert: true });
        // Step 7: Save Updated Content
        await project_model_1.ProjectModel.updateOne({ _id: projectId }, {
            $set: {
                sitemap: rawText,
                websiteContent: "NA",
            },
        });
        return {
            success: true,
            message: "Sitemap is updated successfully.",
            content: { sitemap: rawText },
        };
    }
    catch (error) {
        console.error("Error updating planning data:", error);
        return {
            success: false,
            message: error.message || "Unknown error occurred.",
        };
    }
};
/**
 * Enhanced Git Branches Service with Local Clone and Transfer
 *
 * 1. Checks if repo exists in user's account
 * 2. If not, clones from admin to local temp directory
 * 3. Creates new repo in user's account
 * 4. Pushes cloned content to user's repo
 * 5. Returns branches from user's repo
 * 6. Optionally cleans up admin repo
 */
const getGitBranches = async (projectId, githubUsername, githubAccessToken) => {
    // Create a unique temp directory path with timestamp
    const timestamp = Date.now();
    const tempPath = path_1.default.join(__dirname, "..", "temp", `clone-${projectId}-${timestamp}`);
    const adminRepoUrl = `https://${process.env.ADMIN_GITHUB_TOKEN}@github.com/${process.env.ADMIN_GITHUB_USERNAME}/${projectId}.git`;
    const userRepoUrl = `https://${githubAccessToken}@github.com/${githubUsername}/${projectId}.git`;
    // Ensure temp directory exists
    if (!fs_1.default.existsSync(path_1.default.join(__dirname, "..", "temp"))) {
        fs_1.default.mkdirSync(path_1.default.join(__dirname, "..", "temp"), { recursive: true });
    }
    try {
        // Step 1: Check if repo exists in user's account
        try {
            await axios_1.default.get(`https://api.github.com/repos/${githubUsername}/${projectId}`, {
                headers: { Authorization: `token ${githubAccessToken}` },
            });
            // If exists, directly fetch branches
            const branchesResponse = await axios_1.default.get(`https://api.github.com/repos/${githubUsername}/${projectId}/branches`, { headers: { Authorization: `token ${githubAccessToken}` } });
            return {
                success: true,
                message: "Branches fetched successfully",
                branches: branchesResponse.data,
                repoTransferred: false,
            };
        }
        catch (userRepoError) {
            if (!axios_1.default.isAxiosError(userRepoError))
                throw userRepoError;
            if (userRepoError.response?.status !== 404)
                throw userRepoError;
        }
        // Step 2: Verify repo exists in admin account
        try {
            await axios_1.default.get(`https://api.github.com/repos/${process.env.ADMIN_GITHUB_USERNAME}/${projectId}`, {
                headers: { Authorization: `token ${process.env.ADMIN_GITHUB_TOKEN}` },
            });
        }
        catch (adminRepoError) {
            if (axios_1.default.isAxiosError(adminRepoError) &&
                adminRepoError.response?.status === 404) {
                return {
                    success: false,
                    message: "Repository not found in admin account",
                };
            }
            throw adminRepoError;
        }
        // Step 3: Clean up any existing directory completely
        if (fs_1.default.existsSync(tempPath)) {
            fs_1.default.rmSync(tempPath, { recursive: true, force: true });
            // Wait for filesystem operations to complete
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
        // Step 4: Clone admin repo to local temp directory
        console.log(`Cloning admin repo to ${tempPath}...`);
        try {
            await git.clone(adminRepoUrl, tempPath, ["--no-single-branch"]);
        }
        catch (cloneError) {
            // If clone fails, retry after cleanup
            if (fs_1.default.existsSync(tempPath)) {
                fs_1.default.rmSync(tempPath, { recursive: true, force: true });
                await new Promise((resolve) => setTimeout(resolve, 500));
                await git.clone(adminRepoUrl, tempPath, ["--no-single-branch"]);
            }
            else {
                throw cloneError;
            }
        }
        const localGit = (0, simple_git_1.default)(tempPath);
        // Step 5: Create user repo
        console.log(`Creating user repo ${githubUsername}/${projectId}...`);
        await axios_1.default.post("https://api.github.com/user/repos", {
            name: projectId,
            private: false,
            auto_init: false, // Important for pushing existing content
        }, { headers: { Authorization: `token ${githubAccessToken}` } });
        // Wait for repo creation to propagate
        await new Promise((resolve) => setTimeout(resolve, 3000));
        // Step 6: Push ALL branches to user repo
        console.log("Pushing to user repo...");
        await localGit.removeRemote("origin").catch(() => { });
        await localGit.addRemote("origin", userRepoUrl);
        // Push all branches and tags
        await localGit.push(["-u", "origin", "--all", "--force"]);
        await localGit.push(["--tags"]);
        // Step 7: Optional - Delete from admin account
        try {
            await axios_1.default.delete(`https://api.github.com/repos/${process.env.ADMIN_GITHUB_USERNAME}/${projectId}`, {
                headers: { Authorization: `token ${process.env.ADMIN_GITHUB_TOKEN}` },
            });
            console.log("Admin repo cleaned up successfully");
        }
        catch (deleteError) {
            console.warn("Could not delete admin repo:", deleteError);
        }
        // Step 8: Get branches from user repo
        const branchesResponse = await axios_1.default.get(`https://api.github.com/repos/${githubUsername}/${projectId}/branches`, { headers: { Authorization: `token ${githubAccessToken}` } });
        // Step 9: Clean up temp directory
        if (fs_1.default.existsSync(tempPath)) {
            fs_1.default.rmSync(tempPath, { recursive: true, force: true });
        }
        return {
            success: true,
            message: "Repository transferred and branches fetched successfully",
            branches: branchesResponse.data,
            repoTransferred: true,
        };
    }
    catch (error) {
        console.error("Error in getGitBranches:", error);
        // Final cleanup attempt
        if (fs_1.default.existsSync(tempPath)) {
            try {
                fs_1.default.rmSync(tempPath, { recursive: true, force: true });
            }
            catch (cleanupError) {
                console.error("Final cleanup error:", cleanupError);
            }
        }
        let errorMessage = "Failed to get Git branches";
        if (axios_1.default.isAxiosError(error)) {
            if (error.response?.status === 403) {
                errorMessage = "GitHub API rate limit exceeded";
            }
            else if (error.response?.status === 401) {
                errorMessage = "Invalid GitHub access token";
            }
            else if (error.response?.data?.message) {
                errorMessage = error.response.data.message;
            }
        }
        else if (error instanceof Error) {
            errorMessage = error.message;
        }
        return {
            success: false,
            message: errorMessage,
        };
    }
};
exports.getGitBranches = getGitBranches;
exports.default = {
    generateWebsiteContent: exports.generateWebsiteContent,
    createProject,
    updateContent,
    getChatHistory,
    getProjectData,
    getAllProjects,
    saveCodeEditorData,
    deleteProject,
    generatePlanningData,
    updatePlanningData,
    getGitBranches: exports.getGitBranches,
};
