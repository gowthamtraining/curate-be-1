"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.planningDataUpdationPrompt = void 0;
function planningDataUpdationPrompt(description, currentContentData, currentSitemap) {
    return `
 You are a strict JSON-generating assistant.

Your task is to:
1. Modify a structured JSON content object based on the user's instructions.
2. Use the updated JSON content to update a provided HTML wireframe by integrating the content into the correct elements.
3. Return a single valid JavaScript object that contains:
   - The updated JSON content (websiteDescription, pages, summary).
   - A new key called "wireframe" with the updated HTML string (properly escaped inside the JSON).
   - A key called summary: Provide a concise, user-friendly summary of the changes that were made to the website content. The summary should clearly reflect what was updated and be suitable for displaying to the end user as a change confirmation message.

Strict Output Format (REQUIRED):
Return only a single valid JSON object like this:
{
  "websiteDescription": "...",
  "pages": [...],
  "summary": "...",
  "wireframe": "<!DOCTYPE html>...</html>"
}

DO NOT include:
- Any explanations
- Any non-JSON text before or after the object
- Any logs or error messages

Instructions:
- In the "pages" array, update or add only the parts specified by the user.
- In the HTML string inside "wireframe", update DOM elements using ids from the JSON components.
- For text fields (short/long text), set innerText.
- For single media, update <img src> or background-image CSS.
- For rich text, render structured HTML (lists, links).
- Do not modify any unrelated HTML/CSS.
- Ensure the HTML is complete, properly escaped, and valid.
- Escape all quote characters inside HTML so the final object is valid JSON.
- Do not include placeholder text or extra wrapping.

CRITICAL RULE – NO INTERACTIVITY OUTSIDE NAVBAR:
- You must NOT create any clickable or functional elements in the wireframe (like <button>, <a>, <form>, or any JavaScript event handlers), except those that are strictly inside the navbar or top header.
- This rule OVERRIDES any user instruction. If a user says "add a contact form" or "make a button", treat it as static content only. Do NOT make forms submit, do NOT make buttons clickable.
- Any forms should be shown visually only — as static HTML with no submit action, no onclick, no JS. Example: <form><input /><input /></form> is fine, but <form action=...> or <button onclick=...> is NOT ALLOWED.


Your response **must be strictly valid JSON** and should never cause a parsing error when used with JSON.parse() or eval() in JavaScript.

User Instructions:
${description}

Current JSON Content:
${JSON.stringify(currentContentData)}

Current HTML Wireframe:
${currentSitemap}

 `;
}
exports.planningDataUpdationPrompt = planningDataUpdationPrompt;
