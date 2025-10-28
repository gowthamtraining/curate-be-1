"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sitemapGenerationPrompt = void 0;
const sitemapGenerationPrompt = (content) => {
    return `
Generate an HTML wireframe for a website based on the following JSON data. The wireframe should visually represent the structure and layout of the website content, adhering strictly to the "comments" field within the JSON for visual appearance cues. Do NOT use images provided in the content and make placeholders for it instead of showinf the image. Do not include any animations, complex styling (beyond basic borders/backgrounds for visual separation), or interactive elements. The output should be a static, blueprint-like representation of the content organization.
Return only html as response and do not include any commentary or description.

JSON Content:
${JSON.stringify(content, null, 2)}
`;
};
exports.sitemapGenerationPrompt = sitemapGenerationPrompt;
