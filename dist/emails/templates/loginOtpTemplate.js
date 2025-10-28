"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateLoginOtpEmail = void 0;
const generateLoginOtpEmail = (username, otp) => {
    return {
        subject: "Your login code for AKINO Curate",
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
          <p>Hello ${username},</p>
          
          <p>We received a request to log in to your AKINO Curate account. Please use the code below to proceed:</p>
          
          <p>Your Login OTP: <span class="otp-code">${otp}</span></p>
          
          <p>This code is valid for the next 10 minutes.</p>
          
          <p>If you didn't try to log in, you can safely ignore this message.</p>
          
          <p>The AKINO Curate Team</p>
        </div>
      </body>
    </html>
    `,
    };
};
exports.generateLoginOtpEmail = generateLoginOtpEmail;
