import {
  UserData,
  Credentials,
  OtpCredentials,
  UpdatePassword,
} from "../types/auth.types";
import bcrypt from "bcrypt";
import { UserModel } from "../models/user.model";
import jwt, { JwtPayload } from "jsonwebtoken";
import { sendEmail } from "../utils/mailer";
import OtpModel from "../models/otp.model";
import { generateResetPasswordEmail } from "../emails/templates/resetPasswordTemplate";
import {generateLoginOtpEmail} from "../emails/templates/loginOtpTemplate"
import {generateVerifyEmailTemplate} from "../emails/templates/verfityEmailTemplate"
/**
 * Authenticates a user using their email and password, and returns a JWT token on success.
 *
 * This function performs the following steps:
 * 1. Finds a user by email in the database.
 * 2. Compares the provided plaintext password with the hashed password stored in the database.
 * 3. If the password matches, generates and returns a signed JWT token.
 *
 * @param credentials - An object containing `email` and `password` provided by the user.
 *
 * @returns A Promise that resolves to an object:
 * - `success`: `true` if login was successful, otherwise `false`.
 * - `message`: Describes the result ("Login successful", "Incorrect password", etc.).
 * - `token` (optional): A signed JWT token if login is successful.
 *
 * @throws If any internal error occurs (e.g., database or bcrypt issues), the error is thrown to the caller.
 *
 * @example
 * const result = await loginWithCredentials({ email: "test@example.com", password: "mypassword" });
 * if (result.success) {
 *   console.log("JWT Token:", result.token);
 * }
 */
const loginWithCredentials = async (
  credentials: Credentials
): Promise<{
  success: boolean;
  message: string;
  token?: string;
  user?: Object | any;
}> => {
  try {
    console.log("Login attempt with:", credentials.email);
    const { email, password, otp } = credentials;
    const user = await UserModel.findOne({ email: email }).select("-__v");

    // find user
    if (password) {
      // check if user exist
      if (user) {
        // match passwords
        let match = await bcrypt.compare(password, user?.password);

        // if password is correct, send a token
        if (match) {
          const secret = process.env.JWT_SECRET || "secret-key";
          const token = jwt.sign({ email, id: user._id }, secret, {
            expiresIn: "2d",
          });

          return {
            success: true,
            message: "Login successful.",
            token,
            user: user,
          };
        } else {
          return { success: false, message: "Incorrect password." };
        }
      } else {
        return { success: false, message: "User does not exist." };
      }
    } else {
      const result = await verifyOtp({
        email: email,
        otp: otp,
      });
      if (result.success) {
        return {
          success: true,
          message: "Login successful.",
          token: result.token,
          user: user,
        };
      }
      return { success: false, message: result.message || "Login failed." };
    }
  } catch (error) {
    throw error;
  }
};

/**
 * Registers a new user in the database after validating and hashing the password.
 *
 * @param {UserData} userData - An object containing userName, email, and password of the new user.
 *
 * @returns {Promise<IUser | { success: false; message: string }>}
 * - Returns the created user document on success,
 * - or an object indicating failure if the user already exists.
 *
 * @throws {Error} Throws an error if something goes wrong during the process (e.g., DB failure or hashing issue).
 *
 * @example
 * const newUser = await registerUser({
 *   userName: "john_doe",
 *   email: "john@example.com",
 *   password: "securePassword123"
 * });
 *
 * if ('_id' in newUser) {
 *   console.log("User registered:", newUser._id);
 * } else {
 *   console.log("Error:", newUser.message);
 * }
 */
const registerUser = async (userData: UserData, skipOtpSending: boolean = false) => {
  try {
    const { userName, email, password } = userData;

    // Check if user already exists
    const existingUser = await UserModel.findOne({ email });
    if (existingUser) {
      return { success: false, message: "User already exist." };
    }

    // hash password
    const saltRounds: number = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // create user
    const newUser = new UserModel({
      userName,
      email,
      password: hashedPassword,
      verified: true, // Set to true since OTP is already verified
    });

    const saveResult = await newUser.save();

    // Only send OTP if not skipping (for backward compatibility)
    if (!skipOtpSending) {
      const emailResult = await sendOtp(email);
      if (emailResult.success) return saveResult;
      else return emailResult;
    }

    return saveResult;
  } catch (error) {
    throw error;
  }
};
/**
 * Sends a One-Time Password (OTP) to a user's email address.
 *
 * - If `resend` is false and an OTP already exists for the user, the function will return a failure response.
 * - If `resend` is true, any existing OTP will be deleted and a new one will be generated and sent.
 * - The OTP is valid for 1 minute and is automatically deleted from the database using MongoDB TTL indexing.
 *
 * @param {string} email - The user's email address to send the OTP to.
 * @param {boolean} [resend=false] - Whether this is a resend request. If true, replaces existing OTP.
 * @returns {Promise<{ success: boolean; message: string }>} Result object indicating success or failure.
 *
 * @example
 * const response = await sendOtp("user@example.com", true);
 * if (response.success) {
 *   console.log("OTP sent!");
 * } else {
 *   console.error(response.message);
 * }
 */
const sendOtp = async (
  email: string,
  resend: boolean = false,
  registration: boolean = false,
  userName?: string // Add userName parameter
): Promise<{ success: boolean; message: string }> => {
  try {
    // Resend flow: delete old OTP if exists
    if (resend) {
      await OtpModel.deleteOne({ email });
    } else {
      // Not a resend: check if OTP already exists
      const existingOtp = await OtpModel.findOne({ email });
      if (existingOtp) {
        return {
          success: false,
          message: "OTP already sent. Use resend option if needed.",
        };
      }
    }

    // Generate new OTP
    const otp = Math.floor(1000 + Math.random() * 9000).toString();

    const saveOtp = new OtpModel({
      email,
      otp,
      validity: new Date(Date.now() + 2 * 60 * 1000),
      createdAt: new Date(),
    });

    const saveOtpResult = await saveOtp.save();

    if (!saveOtpResult) {
      return { success: false, message: "Failed to save OTP." };
    }

    // Use the appropriate email template based on registration flag
    const emailTemplate = registration 
      ? generateVerifyEmailTemplate(userName!, otp)
      : generateLoginOtpEmail(userName!, otp);
      
    const emailResponse = await sendEmail(email, emailTemplate.subject, emailTemplate.body);

    if (emailResponse.success) {
      return { success: true, message: "OTP sent." };
    } else {
      return { success: false, message: "Failed to send OTP email." };
    }
  } catch (error) {
    throw error;
  }
};

/**
 * Verifies a user's OTP (One-Time Password) sent to their email address.
 *
 * This function performs the following steps:
 * - Checks if a user with the given email exists.
 * - Looks for a matching OTP document associated with the user.
 * - If the OTP matches, deletes it from the database.
 * - Generates a JWT token valid for 2 days if verification is successful.
 *
 * @param {OtpCredentials} otpCredentials - An object containing the user's email and the OTP to be verified.
 * @param {string} otpCredentials.email - The email address of the user.
 * @param {string} otpCredentials.otp - The OTP to verify against the database.
 *
 * @returns {Promise<{ success: boolean; message: string; token?: string }>}
 * An object containing:
 * - `success`: Whether the verification was successful.
 * - `message`: A message describing the result.
 * - `token` (optional): A JWT token if the OTP is successfully verified.
 *
 * @throws Will throw an error if an unexpected exception occurs during execution.
 */
const verifyOtp = async (
  otpCredentials: OtpCredentials
): Promise<{ success: boolean; message: string; token?: string }> => {
  try {
    const { email, otp } = otpCredentials;
    // Find OTP for this user
    const existingOtp = await OtpModel.findOne({ email });
    console.log(existingOtp, "existingOtp");
    if (!existingOtp || existingOtp.validity < new Date()) {
      return { success: false, message: "OTP not found or expired." };
    }

    // Match OTP
    if (existingOtp.otp !== otp) {
      return { success: false, message: "Invalid OTP." };
    }

    // OTP verified — delete it
    await OtpModel.deleteOne({ email });

    const secret = process.env.JWT_SECRET || "secret-key";
    const token = jwt.sign({ email }, secret, {
      expiresIn: "2d",
    });

    return { success: true, message: "OTP verified successfully.", token };
  } catch (error) {
    throw error;
  }
};

/**
 * Updates a user's password after verifying the provided JWT token.
 *
 * @async
 * @function updatePassword
 * @param {UpdatePassword} passwordData - Object containing the new password and JWT token.
 * @param {string} passwordData.password - The new password to be set.
 * @param {string} passwordData.token - JWT token containing the user's email.
 * @returns {Promise<{ success: boolean, message: string }>} - Returns an object indicating success or failure and a descriptive message.
 *
 * @throws {Error} If any unexpected errors occur during the process.
 *
 * @example
 * const result = await updatePassword({ password: "newStrongPass123", token: "jwt.token.here" });
 * if (result.success) {
 *   console.log("Password updated successfully");
 * } else {
 *   console.log("Error:", result.message);
 * }
 */
const updatePassword = async (
  passwordData: UpdatePassword
): Promise<{
  success: boolean;
  message: string;
}> => {
  try {
    const { password, token } = passwordData;

    if (!password || !token) {
      return { success: false, message: "Password and token are required." };
    }

    const secret = process.env.JWT_SECRET || "secret-key";
    const decoded = jwt.verify(token, secret);

    // Ensure decoded is a valid object
    if (typeof decoded !== "object" || !("email" in decoded)) {
      return { success: false, message: "Invalid token payload." };
    }

    const email = (decoded as JwtPayload).email;
    if (!email || typeof email !== "string") {
      return { success: false, message: "Invalid or missing email in token." };
    }

    const user = await UserModel.findOne({ email });
    if (!user) {
      return { success: false, message: "User does not exist." };
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const updateResult = await UserModel.updateOne(
      { _id: user._id },
      { $set: { password: hashedPassword } }
    );

    if (updateResult.modifiedCount > 0) {
      return {
        success: true,
        message: "Password updated successfully.",
      };
    } else {
      return {
        success: false,
        message: "Password update failed. Please try again.",
      };
    }
  } catch (error: any) {
    console.error("updatePassword error:", error.message);
    return {
      success: false,
      message: "Internal server error.",
    };
  }
};

/**
 * Sends a password reset email to the user with the provided email address.
 *
 * Steps:
 * 1. Validates the user by email.
 * 2. Generates a JWT token for password reset (valid for 2 days).
 * 3. Passes the token and user name to the email template generator.
 * 4. Sends the reset email using the generated content.
 *
 * @param {string} email - The email address of the user requesting a password reset.
 * @returns {Promise<{ success: boolean; message: string }>} Result of the operation.
 */
const sendResetPasswordEmail = async (
  email: string
): Promise<{ success: boolean; message: string }> => {
  try {
    if (!email || typeof email !== "string") {
      return { success: false, message: "A valid email address is required." };
    }

    const user = await UserModel.findOne({ email });
    if (!user) {
      return { success: false, message: "User does not exist." };
    }

    const secret = process.env.JWT_SECRET || "secret-key";
    const token = jwt.sign({ email }, secret, { expiresIn: "10m" });

    // Generate HTML and subject from the template using userName and token
    const { subject, body } = generateResetPasswordEmail(user.userName, token);

    const emailResponse = await sendEmail(email, subject, body);

    if (!emailResponse.success) {
      console.error("Email send failure:", emailResponse);
      return { success: false, message: "Failed to send reset email." };
    }

    return {
      success: true,
      message: "Password reset email sent successfully.",
    };
  } catch (error: any) {
    console.error("sendResetPasswordEmail error:", error.message);
    return {
      success: false,
      message: "Internal server error.",
    };
  }
};

const getCurrentUser = async (userId: string) => {
  const user = await UserModel.findById(userId).select("-password -__v");
  if (!user) {
    return { success: false, message: "User not found." };
  }
  return { success: true, user };
};

interface GitHubUpdateFields {
  githubId?: string;
  githubUsername?: string;
  githubAccessToken?: string;
  isGithubConnected?: boolean;
}

const updateUser = async (userId: string, githubData: GitHubUpdateFields) => {
  try {
    // Create update object with only provided fields
    const update: Partial<GitHubUpdateFields> = {};

    if (githubData.githubId !== undefined) {
      update.githubId = githubData.githubId;
    }
    if (githubData.githubUsername !== undefined) {
      update.githubUsername = githubData.githubUsername;
    }
    if (githubData.githubAccessToken !== undefined) {
      update.githubAccessToken = githubData.githubAccessToken;
    }
    if (githubData.isGithubConnected !== undefined) {
      update.isGithubConnected = githubData.isGithubConnected;
    }

    // Update the user document
    const updatedUser = await UserModel.findByIdAndUpdate(
      userId,
      { $set: update },
      {
        new: true, // Return the updated document
        runValidators: true, // Run schema validators
        upsert: false, // Don't create new if doesn't exist
      }
    ).select("-password -__v"); // Exclude sensitive fields

    if (!updatedUser) {
      throw new Error("User not found");
    }

    console.log("Updated User:", updatedUser);

    return {
      success: true,
      user: updatedUser,
      message: "GitHub information updated successfully",
    };
  } catch (error) {
    console.error("Error updating GitHub info:", error);
    throw error; // Re-throw for controller to handle
  }
};

export default {
  loginWithCredentials,
  registerUser,
  sendOtp,
  verifyOtp,
  updatePassword,
  sendResetPasswordEmail,
  getCurrentUser,
  updateUser,
};
