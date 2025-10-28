"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateResetPasswordEmail = void 0;
const generateResetPasswordEmail = (username, token) => {
    const resetLink = process.env.BASE_URL + "resetpassword?token=" + token;
    return {
        subject: "Reset your Akino Curate password",
        body: `
  <html>
    <head>
      <style>
        body {
          font-family: Arial, sans-serif;
          color: #333;
          line-height: 1.6;
        }
        .container {
          max-width: 600px;
          margin: auto;
          padding: 20px;
          background-color: #f9f9f9;
          border-radius: 6px;
          box-shadow: 0 0 10px rgba(0,0,0,0.05);
        }
        .button {
          display: inline-block;
          padding: 10px 20px;
          margin-top: 20px;
          background-color: #007BFF;
          color: #fff;
          text-decoration: none;
          border-radius: 4px;
        }
        .footer {
          margin-top: 30px;
          font-size: 0.9em;
          color: #777;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <h2>Hello ${username},</h2>
        <p>We received a request to reset the password for your <strong>Akino Curate</strong> account.</p>
        <p>Click the button below to set a new password:</p>
        <a href="${resetLink}" class="button">🔗 Reset Password</a>
        <p class="footer">
          This link will expire in <strong>30 minutes</strong> for your security. <br />
          If you didn’t request a password reset, you can safely ignore this email — your account will remain secure.<br/>
          Akino Curate Team
        </p>
      </div>
    </body>
  </html>
`,
    };
};
exports.generateResetPasswordEmail = generateResetPasswordEmail;
