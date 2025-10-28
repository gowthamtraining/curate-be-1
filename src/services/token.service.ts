// services/token.service.ts
import { UserModel } from "../models/user.model";

export const deductTokens = async (
  userId: string,
  tokensToDeduct: number
): Promise<boolean> => {
  const user = await UserModel.findById(userId);
  if (!user) throw new Error("User not found");

  if (user.tokenBalance <= 0) {
    return false; // No tokens at all, block the request
  }

  // If user doesn't have enough tokens, set balance to 0
  if (user.tokenBalance < tokensToDeduct) {
    user.tokenBalance = 0;
  } else {
    user.tokenBalance -= tokensToDeduct;
  }
  console.log(
    "deductTokens: New token balance:",
    user._id?.toString(),
    user.tokenBalance
  );

  await user.save();
  return true;
};

export const addTokens = async (
  userId: string,
  tokensToAdd: number
): Promise<void> => {
  const user = await UserModel.findById(userId);
  if (!user) throw new Error("User not found");

  user.tokenBalance += tokensToAdd;
  await user.save();
};

export const getTokenBalance = async (userId: string): Promise<number> => {
  const user = await UserModel.findById(userId);
  if (!user) throw new Error("User not found");

  return user.tokenBalance;
};
