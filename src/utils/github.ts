import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import fetch from "node-fetch";

interface PushOptions {
  directory: string;
  repoName: string;
  githubUsername: string;
  githubToken: string;
}

export async function pushFullProjectToGitHub({
  directory,
  repoName,
  githubUsername,
  githubToken,
}: PushOptions): Promise<void> {
  const remoteUrl = `https://${githubUsername}:${githubToken}@github.com/${githubUsername}/${repoName}.git`;

  try {
    // Step 1: Initialize Git
    execSync("git init", { cwd: directory });
    execSync("git add .", { cwd: directory });
    execSync(`git commit -m "Initial commit from CMS"`, { cwd: directory });

    // Step 2: Create the GitHub repo
    const response = await fetch("https://api.github.com/user/repos", {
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
    execSync(`git branch -M main`, { cwd: directory });
    execSync(`git remote add origin ${remoteUrl}`, { cwd: directory });
    execSync(`git push -u origin main`, { cwd: directory });

    console.log("✅ Project pushed successfully to GitHub!");
  } catch (err: any) {
    console.error("❌ Error pushing to GitHub:", err.message);
  }
}
