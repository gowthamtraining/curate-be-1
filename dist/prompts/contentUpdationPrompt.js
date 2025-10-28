"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.contentUpdatePrompt = void 0;
const contentUpdatePrompt = (description, currentContentData) => {
    return `
        Prompt to Modify Website Content:

You are given a structured JSON content representing a website, following strict schema rules.

Your task is to only modify the parts mentioned in the user’s instruction.  
Do not change or reformat anything else — preserve the existing structure and all unchanged fields.

The structure has:
- "websiteDescription": One-line description of the whole site.
- "pages": Array of pages. Each page has:
  - "pageName", "id", "description", "comments", and "components" (sections)
  - Each section has its own "name", "id", "description", "comments", and "components" (fields).
  - Each field includes: "name", "id", "description", "type", "value", "comments".
- "summary": Provide a concise, user-friendly summary of the changes that were made to the website content. The summary should clearly reflect what was updated and be suitable for displaying to the end user as a change confirmation message.

Instructions:
1. Only modify fields relevant to the user’s update (e.g., change the text of a title, add a new project, change background image, update email, etc.).
2. If the user asks to:
   - Add a new page: Insert a new object into the "pages" array (generate UUID for "id").
   - Edit text: Locate the exact component/field and update only its "value".
   - Replace image: Locate the relevant "single media" or "multi media" field and replace its "value" array.
   - Add a new section or field: Append to "components" array at the right place (with valid structure).
3. For new IDs, generate valid UUIDv4 values.
4. Maintain all existing structure, indentation, and keys exactly as they are.
5. Never remove or rename unrelated parts.

Response Format:
Always return the full modified JSON content after applying the user's instructions.  
Do not return explanations or diffs. Output only the final JSON with all structure intact.

Expected Response:
(Return the full original JSON with only the specified fields modified. Preserve all other fields exactly as they are. Do not omit any part of the original content. Do not wrap the response in code blocks. Return only valid JSON — no explanations, comments, or surrounding text.)

User's Instructions:
${description}

Current Content Data:
${JSON.stringify(currentContentData)}
    `;
};
exports.contentUpdatePrompt = contentUpdatePrompt;
