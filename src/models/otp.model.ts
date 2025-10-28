import mongoose, { Schema, Document, model, ObjectId } from "mongoose";

interface OTP extends Document {
  email: string;
  otp: string;
  validity: Date;
  createdAt: Date;
}

const otpSchema = new Schema<OTP>({
  email: { type: String, required: true },
  otp: { type: String, required: true },
  validity: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now, expires: 60 },
});

const OtpModel = model<OTP>("Otp", otpSchema);
export default OtpModel;
