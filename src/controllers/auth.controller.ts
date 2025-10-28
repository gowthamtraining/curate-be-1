import { Request, Response } from "express";
import { authService } from "../services";
import { UserModel } from "../models/user.model";

const loginController = async (req: Request, res: Response): Promise<any> => {
  try {
    const result = await authService.loginWithCredentials(req.body);
    if (result.success) {
      return res.status(200).json(result);
    }
    return res.status(400).json({
      success: false,
      message: result.message || "Login failed. Please check your credentials.",
    });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: "Login failed", error });
  }
};

const registerController = async (req: Request, res: Response): Promise<any> => {
  try {
    const { email, otp } = req.body;
    const otpVerification = await authService.verifyOtp({ email, otp });
    console.log(otpVerification, "otpVerification");
    if (otpVerification.success) {
      // Pass true to skip OTP sending since we already verified it
      const result = await authService.registerUser(req.body, true);

      if (result && typeof result === "object" && "_id" in result) {
        return res.status(201).json({
          success: true,
          message: "User registered successfully.",
          userId: result._id,
          token: otpVerification.token,
        });
      } else {
        return res.status(400).json({
          success: false,
          message: (result as any).message || "User registration failed.",
        });
      }
    } else {
      return res.status(400).json(otpVerification);
    }
  } catch (error: any) {
    console.error("Register error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error during registration.",
      error: error.message || error,
    });
  }
};

const sendOtpController = async (req: Request, res: Response): Promise<any> => {
  try {
    const { email, resend = false, registration = false } = req.body;

    if (!email || typeof email !== "string") {
      return res.status(400).json({
        success: false,
        message: "Valid email is required.",
      });
    }

    let user;
    if (registration) {
      const userExists = await UserModel.exists({ email });
      if (userExists) {
        return res.status(409).json({
          success: false,
          message: "A user with this email already exists.",
        });
      }
    } else {
      user = await UserModel.findOne({ email });
      if (!user) {
        return res.status(409).json({
          success: false,
          message: "User does not exist.",
        });
      }
    }

    const result = await authService.sendOtp(email, resend, registration, user?.userName);

    if (result.success) {
      return res.status(200).json(result);
    } else {
      return res.status(400).json(result);
    }
  } catch (error) {
    console.error("sendOtpController error:", error);
    return res.status(500).json({
      success: false,
      message: "An unexpected error occurred.",
    });
  }
};

const verifyOtpController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { email, otp } = req.body;

    // Validate input
    if (
      !email ||
      typeof email !== "string" ||
      !otp ||
      typeof otp !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid email and OTP are required.",
      });
    }

    const result = await authService.verifyOtp({ email, otp });

    if (result.success) {
      return res.status(200).json(result);
    } else {
      return res.status(400).json(result);
    }
  } catch (error) {
    console.error("verifyOtpController error:", error);
    return res.status(500).json({
      success: false,
      message: "An unexpected error occurred during OTP verification.",
    });
  }
};

const resetPasswordController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { token, password } = req.body;

    if (
      !token ||
      !password ||
      typeof token !== "string" ||
      typeof password !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Token and password are required and must be strings.",
      });
    }

    const result = await authService.updatePassword({ token, password });

    if (result.success) {
      return res.status(200).json(result);
    } else {
      return res.status(400).json(result);
    }
  } catch (error: any) {
    console.error("resetPassword error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error during password reset.",
    });
  }
};

const requestPasswordResetController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { email } = req.body;

    if (!email || typeof email !== "string") {
      return res.status(400).json({
        success: false,
        message: "A valid email is required.",
      });
    }

    const user = await UserModel.exists({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User does not exist.",
      });
    }

    const result = await authService.sendResetPasswordEmail(email);

    if (result.success) {
      return res.status(200).json(result);
    } else {
      return res.status(400).json(result);
    }
  } catch (error: any) {
    console.error("requestPasswordResetController error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error during password reset request.",
    });
  }
};

const getCurrentUserController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { userId } = req.params;
    const result = await authService.getCurrentUser(userId);
    return res.status(200).json(result);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const updateUserController = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {
    const { userId } = req.params;
    console.log("Update User ID:", userId, "Data:", req.body);
    const result = await authService.updateUser(userId, req.body);
    return res.status(200).json(result);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

export default {
  loginController,
  registerController,
  sendOtpController,
  verifyOtpController,
  resetPasswordController,
  requestPasswordResetController,
  getCurrentUserController,
  updateUserController,
};
