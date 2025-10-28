"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.planningDataGenerationPrompt = void 0;
function planningDataGenerationPrompt(description) {
    return `
        Generate a JSON content structure for a custom website. Return only valid JSON — no explanations, comments, or surrounding text.

The JSON must follow this exact format:

1. The root must be an object with three keys:
  - "websiteDescription": A string that briefly describes the website's purpose, audience, or theme. This should be a custom user-defined description.
  - "pages": An array of page objects, each representing a page of the website.
  - "wireframe": Generate an HTML wireframe for a website based on the JSON data. The wireframe should visually represent the structure and layout of the website content, adhering strictly to the "comments" field within the JSON for visual appearance cues. Do NOT use images provided in the content and make placeholders for it instead of showinf the image. Do not include any animations, complex styling (beyond basic borders/backgrounds for visual separation), or interactive elements. The output should be a static, blueprint-like representation of the content organization. Return only html as response and do not include any commentary or description. Do not make clickable buttons in any forms.

2. Each page object inside "pages" must include:
  - "pageName": Name of the page (e.g., "Home", "About", "Contact").
  - "id": A **UUIDv4 string**.
  - "description": A short description of what the page contains or its purpose.
  - "comments": A short explanation of how this page will visually appear and its layout within the website (e.g., "Full-screen landing section with scrolling content", "Two-column layout with image on the left and text on the right").
  - "components": An array of sections in that page.

3. Each section object in "components" must include:
  - "name": Name of the section (e.g., "heroSection", "about company").
  - "id": A **UUIDv4 string**.
  - "description": A short description of the section's role or content.
  - "comments": A short note describing how this section will look (e.g., "Centered text over background image", "Grid layout with icons", "Carousel of testimonials").
  - "components": An array of fields inside that section.

4. Each field object (inside a section’s "components") must include:
  - "name": Name of the field (e.g., "title", "description", "image").
  - "id": A **UUIDv4 string**.
  - "description": A short explanation of what the field represents or how it will be used.
  - "type": Must be one of the following only:
      - "short text" (for short titles or labels)
      - "long text" (for paragraph content)
      - "rich text" (for HTML-formatted string content)
      - "single media" (an array with single element with media url as a string, use royalty-free stock images if needed)
      - "multi media" (an array of media URLs as strings, use royalty-free stock images if needed)
  - "value": The content value, as appropriate to the type
  - "comments": A short note on how and where this field is visually placed or styled in the section (e.g., "Displayed as bold heading", "Image takes 50% width", "Text appears under image in mobile layout").

All fields listed above are mandatory and must be included exactly as specified. Do not use any types or structures other than those listed. Use descriptive and realistic values relevant to the custom website described.

Content must be **realistic and production-quality** — no placeholders. Write clean, relevant text for a live website. Generate content a length and make bigger pages. Use actual stock media URLs (e.g., from Unsplash or Pexels) when needed.

The response must be clean and formatted JSON only.

Example "websiteDescription": "A sleek portfolio site for a freelance web developer showcasing projects, skills, and contact information."

Use the custom description provided below to generate the "websiteDescription" field.

If the custom website description specifies any components, sections, or fields, include them accurately and integrate them meaningfully into the page structures.

Content Description: ${description}
    `;
}
exports.planningDataGenerationPrompt = planningDataGenerationPrompt;
