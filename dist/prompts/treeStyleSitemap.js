"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.treeStyleSitemap = void 0;
function treeStyleSitemap(projectData, oldSitemap, description // It is the user request/prompt for sitemap update
) {
    return `
    You are an expert web architect and sitemap strategist.  
    Using the following business/project details (in JSON format), ${oldSitemap
        ? "**update the existing sitemap below** to reflect the changes in the project details and the user's request."
        : "generate a **structured sitemap** from scratch based on the details"}  

    - Always return the sitemap in a tree-style visual hierarchy (using │, ├──, └── characters).  
    - Start with the project/business name at the top.  
    - Maintain proper indentation and hierarchy.  
    - Return **only the sitemap** (no JSON, no explanations, no extra text).  

    Example format:
    Project Name
    │
    ├── Home
    ├── About Us
    │   ├── Our Story
    │   └── Team
    └── Contact
        └── Contact Form

    Note: Only include the pages listed in the pages array from the Project Data.

    ${oldSitemap
        ? `Old Sitemap:\n${oldSitemap}\n\nUpdated Project Data:\n${projectData}\n\nUser Request:\n${description || "No additional request"}`
        : `Project Data:\n${projectData}`}
  `;
}
exports.treeStyleSitemap = treeStyleSitemap;
