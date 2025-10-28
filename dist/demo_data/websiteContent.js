"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.demoWebsiteContent = void 0;
const demoWebsiteContent = () => {
    return {
        websiteDescription: "A modern personal portfolio website for a MERN stack developer with one year of experience, designed to showcase projects, technical skills, resume, and a contact section for potential employers or clients.",
        pages: [
            {
                pageName: "Home",
                id: "92c301c1-dbd0-4374-812d-6a191d390c44",
                description: "The landing page introducing the developer, their core skills, and a call-to-action.",
                comments: "Full-screen landing section with centered content and smooth scroll to subsequent sections",
                components: [
                    {
                        name: "heroSection",
                        id: "2d02834a-9886-4d4a-9d71-07d9fc6c234b",
                        description: "The introductory section featuring the developer's name, tagline, and call-to-action button.",
                        comments: "Centered text over a blurred tech-themed background image with smooth fade-in animations",
                        components: [
                            {
                                name: "title",
                                id: "e86944b4-0f36-42d5-a186-7082f0df9a3d",
                                description: "Main headline introducing the developer",
                                type: "short text",
                                value: "Hi, I'm Arjun — MERN Stack Developer",
                                comments: "Displayed as bold heading in the center of the hero section",
                            },
                            {
                                name: "tagline",
                                id: "1a0f60f4-cce7-4ecf-8bfb-5c122ce423a0",
                                description: "Short one-line description of expertise",
                                type: "short text",
                                value: "I build fast, responsive full-stack web applications.",
                                comments: "Shown under the title with slightly smaller font size",
                            },
                            {
                                name: "backgroundImage",
                                id: "ccc4565e-1a7b-4f1e-88ce-e842eb3b9b25",
                                description: "Visual background of hero section",
                                type: "single media",
                                value: [
                                    "https://images.unsplash.com/photo-1518770660439-4636190af475",
                                ],
                                comments: "Background image with a dark overlay to ensure text contrast",
                            },
                        ],
                    },
                ],
            },
            {
                pageName: "Projects",
                id: "d7df0e69-cb21-4301-87aa-881b1e49d6de",
                description: "A showcase of selected web development projects built using the MERN stack.",
                comments: "Grid layout with responsive cards showcasing projects, each with an image, title, and description",
                components: [
                    {
                        name: "projectsGrid",
                        id: "5e3f632c-ea02-4d49-9c10-379050b9e7a7",
                        description: "Grid of project previews with image and summary",
                        comments: "3-column grid on desktop, single column on mobile with hover effects",
                        components: [
                            {
                                name: "projectTitle",
                                id: "9ccbb8cd-e238-4de7-8a6b-9675ff93c8e0",
                                description: "Title of one project displayed on the card",
                                type: "short text",
                                value: "TaskTracker — Productivity App",
                                comments: "Bold heading on top of each project card",
                            },
                            {
                                name: "projectImage",
                                id: "4cb66e95-d69c-4f70-9479-3b8d04e1e2ef",
                                description: "Screenshot or banner representing the project",
                                type: "single media",
                                value: [
                                    "https://images.unsplash.com/photo-1581091870622-1e7b2e05b77f",
                                ],
                                comments: "Displayed as thumbnail image above project title",
                            },
                            {
                                name: "projectDescription",
                                id: "cf4219c6-4d33-4c3b-8d3d-501216b54b8c",
                                description: "Short paragraph about what the project does and its tech stack",
                                type: "long text",
                                value: "A full-featured task management app built using React, Node.js, MongoDB, and Express. Includes authentication, real-time updates, and drag-and-drop support.",
                                comments: "Displayed below image and title in readable font",
                            },
                        ],
                    },
                ],
            },
            {
                pageName: "About",
                id: "a4d3540a-7d69-4d65-8f53-24dbe8e708d4",
                description: "Personal and professional background of the developer, along with technical skills.",
                comments: "Two-column layout with profile image on left and text content on right",
                components: [
                    {
                        name: "aboutSection",
                        id: "c5f9d9ab-28cd-4f40-987c-e14e1c0ce62d",
                        description: "Bio and profile of the developer",
                        comments: "Image and skill list in left column; bio and summary in right column",
                        components: [
                            {
                                name: "profileImage",
                                id: "50b9013b-bc99-4096-b0e0-f9a476f61bd2",
                                description: "Professional portrait or avatar of the developer",
                                type: "single media",
                                value: [
                                    "https://images.unsplash.com/photo-1603415526960-f8f58cc5a3d5",
                                ],
                                comments: "Left side profile image styled as circle with shadow",
                            },
                            {
                                name: "bio",
                                id: "f4d5d663-1d1c-47a6-92b3-2d02156cf0d1",
                                description: "Short biography of the developer's background and goals",
                                type: "long text",
                                value: "I'm Arjun, a self-taught MERN stack developer with a passion for building fast, scalable, and intuitive web applications. Over the past year, I've worked on real-world projects and collaborated with small teams to deliver production-ready software.",
                                comments: "Main paragraph beside profile image",
                            },
                            {
                                name: "skills",
                                id: "ab6e66c7-69f8-4265-8ba5-c55cf9b2642c",
                                description: "List of primary technologies and tools used",
                                type: "rich text",
                                value: "<ul><li>MongoDB</li><li>Express.js</li><li>React.js</li><li>Node.js</li><li>Git & GitHub</li><li>Tailwind CSS</li></ul>",
                                comments: "Rendered as bullet list under the bio section",
                            },
                        ],
                    },
                ],
            },
            {
                pageName: "Contact",
                id: "0932d7bc-02a7-48bb-b254-9f0e84f19db7",
                description: "Form and details for reaching out to the developer.",
                comments: "Simple centered contact form with social links below",
                components: [
                    {
                        name: "contactFormSection",
                        id: "fc0c996c-43b2-4ec2-8d5f-b35067c47df3",
                        description: "Form with fields for name, email, and message",
                        comments: "Stacked inputs inside a card-like box with soft shadows",
                        components: [
                            {
                                name: "emailAddress",
                                id: "401349cc-7c3b-491e-9335-f1c8e82bca4e",
                                description: "Field to enter email address",
                                type: "short text",
                                value: "arjun.dev@example.com",
                                comments: "Displayed above the contact form as clickable mail link",
                            },
                            {
                                name: "messageBox",
                                id: "69b5938e-baf3-4217-b0b5-c40f92798fe5",
                                description: "Text area for sending a message",
                                type: "long text",
                                value: "I'd love to connect with you. Feel free to reach out with project ideas, job opportunities, or questions about my work.",
                                comments: "Large input box taking full width under email",
                            },
                            {
                                name: "socialLinks",
                                id: "b858e1b5-c7cb-4a4e-9a95-5c12e0c1ed4c",
                                description: "External links to GitHub, LinkedIn, etc.",
                                type: "rich text",
                                value: "<a href='https://github.com/arjun-dev' target='_blank'>GitHub</a> | <a href='https://linkedin.com/in/arjun-dev' target='_blank'>LinkedIn</a>",
                                comments: "Centered under contact form, styled as icons or links",
                            },
                        ],
                    },
                ],
            },
        ],
    };
};
exports.demoWebsiteContent = demoWebsiteContent;
