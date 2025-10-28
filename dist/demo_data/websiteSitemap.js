"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.websiteSitemap = void 0;
const websiteSitemap = () => {
    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Arjun's Portfolio Wireframe</title>
    <style>
        body {
            font-family: sans-serif;
            margin: 0;
            padding: 0;
            box-sizing: border-box;
            color: #333;
        }
        .section {
            border: 1px dashed #ccc;
            margin-bottom: 20px;
            padding: 20px;
            background-color: #f9f9f9;
        }
        .header {
            background-color: #eee;
            padding: 10px 20px;
            border-bottom: 1px solid #ddd;
            text-align: center;
        }
        .navbar {
            display: flex;
            justify-content: center;
            padding: 10px;
            background-color: #e0e0e0;
            border-bottom: 1px solid #ccc;
        }
        .navbar div {
            margin: 0 15px;
            padding: 5px 10px;
            border: 1px solid #aaa;
            background-color: #ddd;
        }
        /* Home Page Styling */
        #home-page {
            height: 100vh;
            display: flex;
            justify-content: center;
            align-items: center;
            text-align: center;
            background-color: #333; /* Blurred tech-themed background placeholder */
            color: white;
            position: relative;
            overflow: hidden;
        }
        #home-page::before {
            content: "Background Image Placeholder";
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background-color: rgba(0, 0, 0, 0.5); /* Dark overlay */
            display: flex;
            justify-content: center;
            align-items: center;
            font-size: 2em;
            color: rgba(255, 255, 255, 0.3);
            z-index: 0;
        }
        #heroSection {
            position: relative;
            z-index: 1;
        }
        #heroSection h1 {
            font-size: 2.5em;
            font-weight: bold;
            margin-bottom: 10px;
        }
        #heroSection p {
            font-size: 1.2em;
            margin-top: 0;
        }

        /* Projects Page Styling */
        #projects-page {
            padding: 40px 20px;
        }
        #projectsGrid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 20px;
        }
        .project-card {
            border: 1px solid #ddd;
            padding: 15px;
            background-color: #fff;
            text-align: center;
            box-shadow: 2px 2px 5px rgba(0,0,0,0.1);
        }
        .project-card .image-placeholder {
            width: 100%;
            height: 150px;
            background-color: #ccc;
            display: flex;
            justify-content: center;
            align-items: center;
            margin-bottom: 10px;
            font-size: 0.9em;
            color: #666;
            border: 1px dashed #999;
        }
        .project-card h3 {
            font-weight: bold;
            margin-top: 0;
            margin-bottom: 10px;
        }
        .project-card p {
            font-size: 0.9em;
            line-height: 1.4;
        }

        /* About Page Styling */
        #about-page {
            padding: 40px 20px;
            display: flex;
            gap: 40px;
            flex-wrap: wrap;
            justify-content: center;
        }
        #aboutSection {
            display: flex;
            gap: 20px;
            flex-wrap: wrap;
            justify-content: center;
            width: 100%;
        }
        .about-left-column {
            flex: 1;
            min-width: 250px;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 20px;
        }
        .profile-image-placeholder {
            width: 150px;
            height: 150px;
            border-radius: 50%;
            background-color: #bbb;
            display: flex;
            justify-content: center;
            align-items: center;
            font-size: 0.8em;
            color: #555;
            border: 1px dashed #888;
            box-shadow: 0 4px 8px rgba(0,0,0,0.2);
        }
        .about-right-column {
            flex: 2;
            min-width: 300px;
        }
        #skills ul {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            justify-content: center;
        }
        #skills li {
            border: 1px solid #ccc;
            padding: 5px 10px;
            background-color: #eee;
            border-radius: 5px;
        }

        /* Contact Page Styling */
        #contact-page {
            padding: 40px 20px;
            text-align: center;
        }
        #contactFormSection {
            max-width: 500px;
            margin: 0 auto;
            border: 1px solid #ddd;
            padding: 20px;
            background-color: #fff;
            box-shadow: 0 4px 8px rgba(0,0,0,0.1);
        }
        #contactFormSection label {
            display: block;
            margin-bottom: 5px;
            text-align: left;
        }
        #contactFormSection input[type="text"],
        #contactFormSection input[type="email"],
        #contactFormSection textarea {
            width: calc(100% - 20px);
            padding: 10px;
            margin-bottom: 15px;
            border: 1px solid #ccc;
            box-sizing: border-box;
            display: block; /* Stacked inputs */
        }
        #contactFormSection textarea {
            height: 120px; /* Large input box */
        }
        #contactFormSection button {
            padding: 10px 20px;
            background-color: #555;
            color: white;
            border: none;
            cursor: pointer;
        }
        .social-links {
            margin-top: 20px;
            font-size: 1.1em;
        }
        .social-links a {
            color: #007bff;
            text-decoration: none;
            margin: 0 10px;
            border: 1px solid #007bff;
            padding: 5px 10px;
        }
    </style>
</head>
<body>
    <header class="header">
        <h1>Arjun's Portfolio</h1>
    </header>

    <nav class="navbar">
        <div>Home</div>
        <div>Projects</div>
        <div>About</div>
        <div>Contact</div>
    </nav>

    <section id="home-page" class="section">
        <div id="heroSection">
            <h1>Hi, I'm Arjun — MERN Stack Developer</h1>
            <p>I build fast, responsive full-stack web applications.</p>
            <div style="margin-top: 20px; padding: 10px 20px; background-color: #007bff; color: white; display: inline-block;">View My Work</div>
        </div>
    </section>

    <section id="projects-page" class="section">
        <h2>Projects</h2>
        <div id="projectsGrid">
            <div class="project-card">
                <div class="image-placeholder">Project Image Placeholder</div>
                <h3>TaskTracker — Productivity App</h3>
                <p>A full-featured task management app built using React, Node.js, MongoDB, and Express. Includes authentication, real-time updates, and drag-and-drop support.</p>
            </div>
            <div class="project-card">
                <div class="image-placeholder">Project Image Placeholder</div>
                <h3>E-commerce Store</h3>
                <p>An online store with product listings, shopping cart, and secure payment integration. Built with MERN stack and Redux for state management.</p>
            </div>
            <div class="project-card">
                <div class="image-placeholder">Project Image Placeholder</div>
                <h3>Social Media Dashboard</h3>
                <p>A minimalist social media dashboard for tracking analytics and scheduling posts. Features a clean UI and RESTful API integration.</p>
            </div>
        </div>
    </section>

    <section id="about-page" class="section">
        <h2>About Me</h2>
        <div id="aboutSection">
            <div class="about-left-column">
                <div class="profile-image-placeholder">Profile Image Placeholder</div>
                <div id="skills">
                    <h3>Skills</h3>
                    <ul>
                        <li>MongoDB</li>
                        <li>Express.js</li>
                        <li>React.js</li>
                        <li>Node.js</li>
                        <li>Git & GitHub</li>
                        <li>Tailwind CSS</li>
                    </ul>
                </div>
            </div>
            <div class="about-right-column">
                <p id="bio">I'm Arjun, a self-taught MERN stack developer with a passion for building fast, scalable, and intuitive web applications. Over the past year, I've worked on real-world projects and collaborated with small teams to deliver production-ready software.</p>
            </div>
        </div>
    </section>

    <section id="contact-page" class="section">
        <h2>Contact</h2>
        <p style="margin-bottom: 20px;"><a href="mailto:arjun.dev@example.com" style="color: #007bff; text-decoration: none; font-weight: bold;">arjun.dev@example.com</a></p>
        <div id="contactFormSection">
            <p id="messageBox">I'd love to connect with you. Feel free to reach out with project ideas, job opportunities, or questions about my work.</p>
            <form>
                <label for="name">Name:</label>
                <input type="text" id="name" name="name" placeholder="Your Name">

                <label for="email">Email:</label>
                <input type="email" id="email" name="email" placeholder="Your Email">

                <label for="message">Message:</label>
                <textarea id="message" name="message" placeholder="Your Message"></textarea>

                <button type="submit">Send Message</button>
            </form>
            <div class="social-links">
                <a href="https://github.com/arjun-dev" target="_blank">GitHub</a> | <a href="https://linkedin.com/in/arjun-dev" target="_blank">LinkedIn</a>
            </div>
        </div>
    </section>
</body>
</html>
`;
};
exports.websiteSitemap = websiteSitemap;
