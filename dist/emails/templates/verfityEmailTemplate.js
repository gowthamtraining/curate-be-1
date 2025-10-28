"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateVerifyEmailTemplate = void 0;
const generateVerifyEmailTemplate = (username, otp) => {
    return {
        subject: "Verify your email to get started",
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
          }
          .otp-code {
            font-size: 24px;
            font-weight: bold;
            margin: 20px 0;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <p>Hello User,</p>
          
          <p>Thanks for signing up! Please use the verification code below to complete your registration:</p>
          
          <p>Your OTP Code: <span class="otp-code">${otp}</span></p>
          
          <p>This code will expire in 10 minutes. If you didn't request this, you can safely ignore this email.</p>
          
          <p>The AKINO Curate Team</p>
        </div>
      </body>
    </html>
    `,
    };
};
exports.generateVerifyEmailTemplate = generateVerifyEmailTemplate;
