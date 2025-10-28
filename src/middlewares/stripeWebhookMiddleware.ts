// middlewares/cashfreeWebhookMiddleware.ts
import type { RequestHandler } from "express";
import crypto from "crypto";

type CashfreeEvent = any; // tighten later based on your event schema

export const cashfreeWebhookMiddleware: RequestHandler = (req, res, next) => {
  try {
    // Cashfree sends RAW body; route must use express.raw({ type: "application/json" })
    const signature =
      req.header("x-webhook-signature") || req.header("X-Webhook-Signature");
    const secret = process.env.CASHFREE_WEBHOOK_SECRET || "";

    if (!signature || !secret) {
      res.status(400).send("Missing signature/secret");
      return; // <- ensure function returns void
    }

    const raw = req.body as Buffer; // body is a Buffer due to express.raw
    if (!Buffer.isBuffer(raw)) {
      res.status(400).send("Body must be raw Buffer");
      return;
    }

    const computed = crypto
      .createHmac("sha256", secret)
      .update(raw)
      .digest("base64");

    if (computed !== signature) {
      res.status(400).send("Invalid signature");
      return;
    }

    // Parse AFTER verifying
    const parsed: CashfreeEvent = JSON.parse(raw.toString("utf8"));
    (req as any).cashfreeEvent = parsed;

    next(); // <- don’t return res / keep type as void
  } catch (err) {
    console.error("Cashfree webhook parse/verify error:", err);
    res.status(400).send("Webhook Error");
    return;
  }
};
