import nodemailer from "nodemailer";
import SMTPTransport from "nodemailer/lib/smtp-transport";
import dotenv from "dotenv";

dotenv.config();

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  secure: false,
  auth: {
    user: process.env.SMTP_USERNAME,
    pass: process.env.SMTP_PASSWORD,
  },
} as SMTPTransport.Options);

/**
 * Sends an email using the configured transporter.
 *
 * @param to - Recipient email address or array of addresses
 * @param subject - Subject line of the email
 * @param html - HTML content of the email body
 * @returns An object indicating whether the email was sent successfully.
 */
export const sendEmail = async (
  to: string | string[],
  subject: string,
  html: string
): Promise<{ success: boolean; message?: string }> => {
  try {
    const res =await transporter.sendMail({
      from: process.env.SMTP_USERID,
      to,
      subject,
      html,
    });
    return { success: true };
  } catch (error) {
    console.error("Error sending email:", error);
    return {
      success: false,
      message: error instanceof Error ? error.message : "Unknown error",
    };
  }
};
