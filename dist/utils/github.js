"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.pushFullProjectToGitHub = void 0;
const child_process_1 = require("child_process");
const node_fetch_1 = __importDefault(require("node-fetch"));
async function pushFullProjectToGitHub({ directory, repoName, githubUsername, githubToken, }) {
    const remoteUrl = `https://${githubUsername}:${githubToken}@github.com/${githubUsername}/${repoName}.git`;
    try {
        // Step 1: Initialize Git
        (0, child_process_1.execSync)("git init", { cwd: directory });
        (0, child_process_1.execSync)("git add .", { cwd: directory });
        (0, child_process_1.execSync)(`git commit -m "Initial commit from CMS"`, { cwd: directory });
        // Step 2: Create the GitHub repo
        const response = await (0, node_fetch_1.default)("https://api.github.com/user/repos", {
            method: "POST",
            headers: {
                Authorization: `token ${githubToken}`,
                "Content-Type": "application/json",
                Accept: "application/vnd.github+json",
            },
            body: JSON.stringify({
                name: repoName,
                private: false,
            }),
        });
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`GitHub API error: ${response.status} ${errorText}`);
        }
        // Step 3: Push to GitHub
        (0, child_process_1.execSync)(`git branch -M main`, { cwd: directory });
        (0, child_process_1.execSync)(`git remote add origin ${remoteUrl}`, { cwd: directory });
        (0, child_process_1.execSync)(`git push -u origin main`, { cwd: directory });
        console.log("✅ Project pushed successfully to GitHub!");
    }
    catch (err) {
        console.error("❌ Error pushing to GitHub:", err.message);
    }
}
exports.pushFullProjectToGitHub = pushFullProjectToGitHub;
