"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendEmail = void 0;
const nodemailer_1 = __importDefault(require("nodemailer"));
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const transporter = nodemailer_1.default.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: false,
    auth: {
        user: process.env.SMTP_USERNAME,
        pass: process.env.SMTP_PASSWORD,
    },
});
/**
 * Sends an email using the configured transporter.
 *
 * @param to - Recipient email address or array of addresses
 * @param subject - Subject line of the email
 * @param html - HTML content of the email body
 * @returns An object indicating whether the email was sent successfully.
 */
const sendEmail = async (to, subject, html) => {
    try {
        await transporter.sendMail({
            from: process.env.SMTP_USERID,
            to,
            subject,
            html,
        });
        return { success: true };
    }
    catch (error) {
        console.error("Error sending email:", error);
        return {
            success: false,
            message: error instanceof Error ? error.message : "Unknown error",
        };
    }
};
exports.sendEmail = sendEmail;
