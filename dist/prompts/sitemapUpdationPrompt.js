"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sitemapUpdationPrompt = void 0;
const sitemapUpdationPrompt = (currentContent, currentSitemap) => {
    return `
    HTML Wireframe Update and Content Integration

    You are an expert web developer tasked with updating an HTML wireframe. You'll receive a JSON object that defines the desired content and structure of a website, and an existing HTML file. Your goal is to integrate the provided content into the HTML and make structural adjustments as specified by the JSON, while preserving all existing styles and non-content-related HTML attributes.
    
    Instructions for the AI:

    1. Parse the JSON Data: Analyze the provided JSON object. Identify the pages and their nested components. Pay close attention to the id, type, and value fields for each component, as well as any comments that describe its intended placement or styling.

    2. Locate and Update Content:
        - For any component with a type of "short text" or "long text", find the corresponding HTML element in the wireframe using its id. Update the textContent or innerText of that HTML element with the value from the JSON.
        - For components with type "single media", locate the relevant HTML element. If it's an <img> tag, update its src attribute with the URL from the value array. If it's a div or similar element used as a background image placeholder, update its background-image CSS property with the URL. Remove any placeholder text (e.g., "Background Image Placeholder") if applicable.
        - For components with type "rich text", dynamically generate or update the HTML structure as needed (e.g., creating <li> elements for a skill list, or <a> tags for social links) based on the value. Ensure the content is properly formatted (e.g., separated by pipes for social links, as in "GitHub | LinkedIn").
    
    3. Add/Remove HTML Elements:
        - Adding Elements: If the JSON defines a page or component that is not present in the current HTML wireframe, create the necessary HTML structure for it. Insert this new HTML into the appropriate location within the <body> of the document, adhering to the logical flow of the website and any comments in the JSON.
        - Removing Elements: If a page or component that exists in the HTML wireframe is no longer present or explicitly marked for removal in the JSON, delete the corresponding HTML element and its children.
    
    4. Preserve Unaffected Code: Crucially, do not alter any HTML elements, attributes, or CSS rules within the <style> block that are not directly addressed by the content or structural changes defined in the JSON. Your task is solely to integrate the JSON content and modify the structure as indicated, maintaining the existing design and functionality otherwise.

    5. Output: Provide the complete and updated HTML code. Do not include any commentary, explanations, or additional text. Provide only the HTML code as the output.

    Here's the JSON data representing the desired website structure and content:
    ${JSON.stringify(currentContent)}

    Here's the HTML wireframe you need to modify:
    ${currentSitemap}
    `;
};
exports.sitemapUpdationPrompt = sitemapUpdationPrompt;
