import express from "express";
import { verifyToken } from "../middlewares/authMiddleware";
import { subscriptionController } from "../controllers";
import { cashfreeWebhookMiddleware } from "../middlewares/stripeWebhookMiddleware";

const router = express.Router();

// Protected
router.post(
  "/continue-with-free",
  verifyToken,
  subscriptionController.continueWithFreeController
);


router.post(
  "/create-order",
  verifyToken,
  subscriptionController.createOrderController
);

router.post(
  "/verify-payment",
  verifyToken,
  subscriptionController.verifyPaymentController
);

router.get("/plans", verifyToken, subscriptionController.getPlansController);

router.get(
  "/balance/:userId",
  verifyToken,
  subscriptionController.getTokenBalanceController
);

// Webhook (unprotected + raw body)
router.post(
  "/webhook",
  express.raw({ type: "application/json" }),
  (req, _res, next) => {
    console.log("[CF] webhook hit");
    next();
  }, // debug log
  cashfreeWebhookMiddleware,
  subscriptionController.handleWebhookController
);

export default router;
