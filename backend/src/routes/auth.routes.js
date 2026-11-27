const router = require('express').Router();
const { authLimiter } = require('../middleware/rateLimiter');
const { validate } = require('../middleware/auth');
const { avatarUpload } = require('../middleware/upload');
const {
  register, login, refreshTokens, logout, forgotPassword, resetPassword,
} = require('../controllers/auth.controller');
const {
  registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema,
} = require('../utils/validators');

router.post('/register', authLimiter, avatarUpload.single('avatar'), validate(registerSchema), register);
router.post('/login', authLimiter, validate(loginSchema), login);
router.post('/refresh', refreshTokens);
router.post('/logout', logout);
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), resetPassword);

module.exports = router;
