// models/user.model.ts
import { Document, model, Schema } from "mongoose";

interface ISubscription {
  planId: string;
  planName: string;
  monthlyTokens: number;
  price: number;
  status: "active" | "canceled" | "expired";
  currentPeriodEnd: Date;
  stripeSubscriptionId?: string;
  stripeCustomerId?: string;
}

interface IUser extends Document {
  userName: string;
  email?: string;
  password?: string | any;
  verified: boolean;
  githubId?: string;
  avatar?: string;
  githubUsername?: string;
  isGithubConnected: boolean;
  isPureGithubAccount: boolean;
  githubAccessToken?: string;
  tokenBalance: number;
  subscription?: ISubscription;
  stripeCustomerId?: string;
}

const subscriptionSchema = new Schema<ISubscription>({
  planId: { type: String, required: true },
  planName: { type: String, required: true },
  monthlyTokens: { type: Number, required: true },
  price: { type: Number, required: true },
  status: {
    type: String,
    required: true,
    enum: ["active", "canceled", "expired"],
    default: "active",
  },
  currentPeriodEnd: { type: Date, required: true },
  stripeSubscriptionId: { type: String },
  stripeCustomerId: { type: String },
});

const userSchema = new Schema<IUser>(
  {
    userName: { type: String, required: true },
    email: { type: String, required: false },
    password: { type: String, required: false },
    verified: { type: Boolean, require: true },
    githubId: { type: String, default: "" },
    avatar: { type: String, default: "" },
    githubUsername: { type: String, default: "" },
    isGithubConnected: { type: Boolean, default: false },
    isPureGithubAccount: { type: Boolean, default: false },
    githubAccessToken: { type: String },
    tokenBalance: { type: Number, default: 9999999 }, // Set high default for BETA users
    subscription: { type: subscriptionSchema },
    stripeCustomerId: { type: String },
  },
  { timestamps: true }
);

export const UserModel = model<IUser>("Users", userSchema);
