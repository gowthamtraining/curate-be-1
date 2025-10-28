// services/subscription.service.ts
import axios from "axios";
import crypto from "crypto"; // (kept if you also use signature helpers elsewhere)
import { UserModel } from "../models/user.model";
import { addTokens } from "./token.service";

const CF_BASE =
  (process.env.CASHFREE_ENVIRONMENT || "TEST").toUpperCase() === "PRODUCTION"
    ? "https://api.cashfree.com"
    : "https://sandbox.cashfree.com";

const CF_HEADERS = {
  "x-client-id": process.env.CASHFREE_APP_ID || "",
  "x-client-secret": process.env.CASHFREE_SECRET_KEY || "",
  "x-api-version": "2023-08-01",
  "Content-Type": "application/json",
};

// Keep in sync with UI (amounts should match INR if order_currency=INR)
const PLANS = {
  free: {
    id: "free",
    name: "Free Plan",
    monthlyTokens: 50,
    price: 0,
  },
  starter: {
    id: "starter",
    name: "Starter Plan",
    monthlyTokens: 200,
    price: 1599,
    cashfreePlanId: process.env.CASHFREE_PRO_PLAN_ID || "",
  },
  pro: {
    id: "pro",
    name: "Pro Plan",
    monthlyTokens: 500,
    price: 4099,
    cashfreePlanId: process.env.CASHFREE_PRO_PLAN_ID || "",
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise Plan",
    monthlyTokens: 200000,
    price: 99.99,
    cashfreePlanId: process.env.CASHFREE_BUSINESS_PLAN_ID || "",
  },
};

export type ContinueWithFreeResult = {
  success: boolean;
  message: string;
};

export type CreateOrderResult = {
  orderId: string;
  paymentSessionId: string;
};

export const continueWithFree = async (
  userId: string,
  planId: string
): Promise<ContinueWithFreeResult> => {
  const plan = PLANS[planId as keyof typeof PLANS];
  if (!plan) throw new Error("Invalid plan");

  const user = await UserModel.findById(userId);
  if (!user) throw new Error("User not found");

  const currentPeriodEnd = new Date();
  currentPeriodEnd.setDate(currentPeriodEnd.getDate() + 30);
  await UserModel.findByIdAndUpdate(userId, {
    subscription: {
      planId: plan.id,
      planName: plan.name,
      monthlyTokens: plan.monthlyTokens,
      price: plan.price,
      status: "active",
      currentPeriodEnd,
      stripeSubscriptionId: undefined,
      stripeCustomerId: "",
    },
    tokenBalance: user.tokenBalance + plan.monthlyTokens,
  });

  return {
    success: true,
    message: `Successfully subscribed to free plan: ${plan.name}`,
  };
};
export const createOrder = async (
  userId: string,
  planId: string
): Promise<CreateOrderResult> => {
  const plan = PLANS[planId as keyof typeof PLANS];
  if (!plan) throw new Error("Invalid plan");

  const user = await UserModel.findById(userId);
  if (!user) throw new Error("User not found");

  const orderId = `sub_${plan.id}_${userId}_${Date.now()}`;

  const payload = {
    order_id: orderId,
    order_amount: plan.price,
    order_currency: "INR",
    customer_details: {
      customer_id: userId,
      customer_email: user.email || "noemail@example.com",
      customer_phone: "9999999999",
    },
    order_meta: {
      return_url: `${process.env.FRONTEND_URL}/subscription/success?order_id={order_id}`,
      notify_url: `${process.env.BACKEND_URL}/subscription/webhook`, // MUST be public HTTPS in prod
    },
    order_note: JSON.stringify({ userId, planId }),
  };

  // Helpful for debugging
  console.log(payload, "payload");

  const { data } = await axios.post(`${CF_BASE}/pg/orders`, payload, {
    headers: CF_HEADERS,
  });

  console.log(data, "datadatadata");
  const currentPeriodEnd = new Date();
  currentPeriodEnd.setDate(currentPeriodEnd.getDate() + 30);
  await UserModel.findByIdAndUpdate(userId, {
    subscription: {
      planId: plan.id,
      planName: plan.name,
      monthlyTokens: plan.monthlyTokens,
      price: plan.price,
      status: "active",
      currentPeriodEnd,
      stripeSubscriptionId: undefined, // legacy field reused as blank
      stripeCustomerId: "", // keep CF payment id here for reference
    },
    tokenBalance: user.tokenBalance + plan.monthlyTokens,
  });
  return {
    orderId,
    paymentSessionId: data.payment_session_id,
  };
};

export const getOrderStatus = async (orderId: string) => {
  const { data } = await axios.get(`${CF_BASE}/pg/orders/${orderId}`, {
    headers: CF_HEADERS,
  });
  return data;
};

/* -------------------- Helpers for robust processing -------------------- */

function decodeHtmlEntities(s: string) {
  // Cashfree sometimes HTML-encodes order_note in responses/webhooks
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&amp;/g, "&");
}

function extractUserAndPlan(order: any) {
  let userId = "";
  let planId = "";

  try {
    if (order?.order_note) {
      const noteStr = decodeHtmlEntities(order.order_note);
      const note = JSON.parse(noteStr);
      userId = note?.userId || "";
      planId = note?.planId || "";
    }
  } catch {
    // fallthrough to order_id parsing
  }

  if (!userId || !planId) {
    const oid: string = order?.order_id || "";
    const parts = oid.split("_"); // sub_{planId}_{userId}_{ts}
    if (parts.length >= 4) {
      planId = parts[1];
      userId = parts[2];
    }
  }
  return { userId, planId };
}

async function grantSubscription(
  userId: string,
  planId: string,
  plan: (typeof PLANS)[keyof typeof PLANS],
  paymentId?: string,
  source: "webhook" | "verify" = "webhook"
) {
  const currentPeriodEnd = new Date();
  currentPeriodEnd.setDate(currentPeriodEnd.getDate() + 30);

  // Update subscription
  await UserModel.findByIdAndUpdate(userId, {
    subscription: {
      planId: plan.id,
      planName: plan.name,
      monthlyTokens: plan.monthlyTokens,
      price: plan.price,
      status: "active",
      currentPeriodEnd,
      stripeSubscriptionId: undefined, // legacy field reused as blank
      stripeCustomerId: paymentId || "", // keep CF payment id here for reference
    },
  });

  // Credit tokens (idempotency note: if CF retries webhooks, this may run twice.
  // Add your own de-dupe by tracking processed orderIds if needed.)
  await addTokens(userId, plan.monthlyTokens);

  console.log(
    `[CF:${source}] granted ${plan.monthlyTokens} tokens to ${userId} on ${planId}`
  );
}

/* -------------------- Webhook + Verify processors -------------------- */

// Webhook: accept either known types OR PAID status
export const handleWebhookEvent = async (event: any) => {
  const type: string = event?.type || event?.event || "";
  const data = event?.data || {};
  const order = data.order || {};
  const payment = data.payment || {};
  const orderStatus = String(order?.order_status || "").toUpperCase();

  console.log("[CF webhook] type:", type, "status:", orderStatus);

  const { userId, planId } = extractUserAndPlan(order);
  if (!userId || !planId) {
    console.warn("[CF webhook] could not extract user/plan", {
      order_id: order?.order_id,
    });
    return;
  }

  const plan = (PLANS as any)[planId];
  if (!plan) {
    console.warn("[CF webhook] unknown planId:", planId);
    return;
  }

  const successByType = type === "PAYMENT_SUCCESS" || type === "ORDER_PAID";
  const successByStatus = orderStatus === "PAID";

  if (successByType || successByStatus) {
    await grantSubscription(
      userId,
      planId,
      plan,
      payment?.payment_id,
      "webhook"
    );
    return;
  }

  if (type === "PAYMENT_FAILED" || orderStatus === "FAILED") {
    console.log("[CF webhook] payment failed", { order_id: order?.order_id });
    return;
  }

  console.log("[CF webhook] unhandled event", {
    type,
    orderStatus,
    order_id: order?.order_id,
  });
};

// Verify route fallback: if PAID, grant here too (idempotent in practice if you add de-dupe)
export const processPaidOrderStatus = async (orderStatusObj: any) => {
  const order = orderStatusObj || {};
  const status = String(order?.order_status || "").toUpperCase();
  if (status !== "PAID") return;

  const { userId, planId } = extractUserAndPlan(order);
  if (!userId || !planId) return;

  const plan = (PLANS as any)[planId];
  if (!plan) return;

  await grantSubscription(userId, planId, plan, order?.cf_payment_id, "verify");
};
