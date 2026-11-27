const { z } = require('zod');

const registerSchema = z.object({
  name: z.string().min(2).max(50),
  email: z.string().email(),
  password: z.string().min(8).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

const resetPasswordSchema = z.object({
  token: z.string(),
  password: z.string().min(8).max(100),
});

const sendMessageSchema = z.object({
  type: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'VOICE', 'FILE', 'SYSTEM']).default('TEXT'),
  content: z.string().max(4000).optional(),
  replyToId: z.string().uuid().optional(),
  isForwarded: z.boolean().optional(),
});

const createConversationSchema = z.object({
  participantIds: z.array(z.string().uuid()).min(1),
  isGroup: z.boolean().default(false),
  name: z.string().min(1).max(100).optional(),
});

const createGroupSchema = z.object({
  name: z.string().min(1).max(100),
  participantIds: z.array(z.string().uuid()).min(1),
});

const updateProfileSchema = z.object({
  name: z.string().min(2).max(50).optional(),
  about: z.string().max(139).optional(),
});

const createStatusSchema = z.object({
  type: z.enum(['text', 'image', 'video']).default('text'),
  content: z.string().max(700).optional(),
  bgColor: z.string().optional(),
  font: z.string().optional(),
});

module.exports = {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  sendMessageSchema,
  createConversationSchema,
  createGroupSchema,
  updateProfileSchema,
  createStatusSchema,
};
