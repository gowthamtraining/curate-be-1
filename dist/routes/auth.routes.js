"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const controllers_1 = require("../controllers");
const passport_1 = __importDefault(require("passport"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const authMiddleware_1 = require("../middlewares/authMiddleware");
const router = express_1.default.Router();
// Regular authentication routes
router.post("/login", controllers_1.authController.loginController);
router.post("/signup", controllers_1.authController.registerController);
router.post("/sendOtp", controllers_1.authController.sendOtpController);
router.post("/verifyOtp", controllers_1.authController.verifyOtpController);
router.post("/resetPassword", controllers_1.authController.resetPasswordController);
router.post("/requestPasswordReset", controllers_1.authController.requestPasswordResetController);
// GitHub Authentication Routes
router.get("/github", (req, res, next) => {
    const state = req.query.state?.toString() || '';
    passport_1.default.authenticate("github", {
        scope: ["user:email", "repo"],
        state: state,
        session: false
    })(req, res, next);
});
router.get("/github/callback", passport_1.default.authenticate("github", {
    failureRedirect: "/login?error=github_auth_failed",
    session: false
}), async (req, res) => {
    try {
        const user = req.user;
        const token = jsonwebtoken_1.default.sign({
            id: user._id,
            email: user.email,
            username: user.userName,
        }, process.env.JWT_SECRET, { expiresIn: "2d" });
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
    }
    catch (error) {
        console.error("GitHub callback error:", error);
        res.redirect("/login?error=github_processing_failed");
    }
});
// User management routes
router.get("/currentUser/:userId", authMiddleware_1.verifyToken, controllers_1.authController.getCurrentUserController);
router.post("/updateUser/:userId", authMiddleware_1.verifyToken, controllers_1.authController.updateUserController);
exports.default = router;
