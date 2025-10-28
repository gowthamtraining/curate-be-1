import { Request, Response } from "express";
import { getTokenBalance } from "../services/token.service";
import {
  continueWithFree,
  createOrder,
  getOrderStatus,
  handleWebhookEvent,
} from "../services/subscription.service";

const continueWithFreeController = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id || req.body.userId; // from verifyToken or body
    const { planId } = req.body;

    const out = await continueWithFree(userId, planId);
    res.json(out); // { success, message }
  } catch (err: any) {
    console.error("continueWithFree error:", err);
    res.status(400).json({ error: err.message });
  }
};

const createOrderController = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id || req.body.userId; // your verifyToken attaches user
    const { planId } = req.body;
    const out = await createOrder(userId, planId);
    console.log(out, "out");
    res.json(out); // { orderId, paymentSessionId }
  } catch (err: any) {
    console.error("createOrder error:", err);
    res.status(400).json({ error: err.message });
  }
};

// If you want a server verify after success page
const verifyPaymentController = async (req: Request, res: Response) => {
  try {
    const { orderId } = req.body;
    const status = await getOrderStatus(orderId);
    res.json(status);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
};

const handleWebhookController = async (req: Request, res: Response) => {
  try {
    const event = (req as any).cashfreeEvent;
    await handleWebhookEvent(event);
    res.sendStatus(200);
  } catch (err) {
    console.error("webhook err:", err);
    res.sendStatus(200); // respond 200 to avoid retries storms; log for triage
  }
};

const getPlansController = async (_: Request, res: Response) => {
  res.json([
    {
      id: "free",
      name: "Free Plan",
      monthlyTokens: "50",
      price: "0",
      features: ["Subdomain Hosting", "Limited AI Support", "1 Project"],
    },
    {
      id: "starter",
      name: "Starter Plan",
      monthlyTokens: "200",
      price: "1,599",
      features: ["Custom Domain + SSL", "Full AI Prompts", "3 Project"],
    },
    {
      id: "pro",
      name: "Pro Plan",
      monthlyTokens: "500",
      price: "4,099",
      features: [
        "Custom Domain + SSL + CDN",
        "Full AI Integration + Custom Prompts",
        "10 Project",
      ],
    },
    {
      id: "agency",
      name: "Agency Plan",
      monthlyTokens: "Custom",
      price: "Custom",
      features: [
        "Enterprise-level Hosting + Private Cloud",
        "Full AI + Custom Models",
        "Unlimited Projects",
      ],
    },
  ]);
};

const getTokenBalanceController = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const balance = await getTokenBalance(userId);
    res.json({ balance });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
};

export default {
  continueWithFreeController,
  createOrderController,
  verifyPaymentController,
  handleWebhookController,
  getPlansController,
  getTokenBalanceController,
};
