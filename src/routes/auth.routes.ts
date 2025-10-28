import express, { NextFunction, Request, Response } from "express";
import { authController } from "../controllers";
import passport from "passport";
import jwt from "jsonwebtoken";
import { verifyToken } from "../middlewares/authMiddleware";

const router = express.Router();

// Regular authentication routes
router.post("/login", authController.loginController);
router.post("/signup", authController.registerController);
router.post("/sendOtp", authController.sendOtpController);
router.post("/verifyOtp", authController.verifyOtpController);
router.post("/resetPassword", authController.resetPasswordController);
router.post(
  "/requestPasswordReset",
  authController.requestPasswordResetController
);

// GitHub Authentication Routes
router.get("/github", (req, res, next) => {
  const state = req.query.state?.toString() || '';
  passport.authenticate("github", {
    scope: ["user:email", "repo"],
    state: state,
    session: false
  })(req, res, next);
});

router.get("/github/callback", 
  passport.authenticate("github", { 
    failureRedirect: "/login?error=github_auth_failed",
    session: false 
  }),
  async (req: Request, res: Response) => {
    try {
      const user = req.user as any;
      const token = jwt.sign(
        {
          id: user._id,
          email: user.email,
          username: user.userName,
        },
        process.env.JWT_SECRET!,
        { expiresIn: "2d" }
      );

      res.send(`
        <html>
          <body>
            <script>
              window.opener.postMessage({
                token: '${token}',
                user: ${JSON.stringify(user)},
                ${req.query.state?.toString().startsWith('connect:') ? 'isConnection: true' : 'isNewUser: true'}
              }, '${process.env.BASE_URL}');
              window.close();
            </script>
          </body>
        </html>
      `);
    } catch (error) {
      console.error("GitHub callback error:", error);
      res.redirect("/login?error=github_processing_failed");
    }
  }
);

// User management routes
router.get(
  "/currentUser/:userId",
  verifyToken,
  authController.getCurrentUserController
);

router.post(
  "/updateUser/:userId",
  verifyToken,
  authController.updateUserController
);

export default router;