const router = require('express').Router();
const { authenticate, validate } = require('../middleware/auth');
const { avatarUpload } = require('../middleware/upload');
const { updateProfileSchema } = require('../utils/validators');
const {
  getMe, updateMe, updatePrivacy, updateNotifications,
  updatePushToken, searchUsers, getUserById, getStarredMessages,
} = require('../controllers/user.controller');

router.use(authenticate);

router.get('/me', getMe);
router.put('/me', avatarUpload.single('avatar'), validate(updateProfileSchema), updateMe);
router.put('/me/privacy', updatePrivacy);
router.put('/me/notifications', updateNotifications);
router.put('/me/push-token', updatePushToken);
router.get('/search', searchUsers);
router.get('/starred-messages', getStarredMessages);
router.get('/:id', getUserById);

module.exports = router;
