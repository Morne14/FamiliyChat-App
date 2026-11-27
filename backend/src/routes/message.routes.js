const router = require('express').Router();
const { authenticate, validate } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { uploadLimiter } = require('../middleware/rateLimiter');
const { sendMessageSchema } = require('../utils/validators');
const {
  getMessages, sendMessage, markRead, deleteMessage,
  pinMessage, unpinMessage, starMessage, unstarMessage, searchMessages,
} = require('../controllers/message.controller');

router.use(authenticate);

router.get('/:conversationId', getMessages);
router.post('/:conversationId', uploadLimiter, upload.single('media'), validate(sendMessageSchema), sendMessage);
router.post('/:conversationId/read', markRead);
router.get('/:conversationId/search', searchMessages);
router.delete('/:conversationId/pin/:messageId', unpinMessage);
router.post('/:conversationId/pin/:messageId', pinMessage);
router.delete('/:id', deleteMessage);
router.post('/:id/star', starMessage);
router.delete('/:id/star', unstarMessage);

module.exports = router;
