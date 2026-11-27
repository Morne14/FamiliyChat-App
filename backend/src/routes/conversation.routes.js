const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { avatarUpload } = require('../middleware/upload');
const {
  getConversations, getOrCreateDM, createGroup, getConversation,
  updateGroup, addMembers, removeMember, promoteMember,
  muteConversation, unmuteConversation, getMediaGallery,
} = require('../controllers/conversation.controller');

router.use(authenticate);

router.get('/', getConversations);
router.post('/dm', getOrCreateDM);
router.post('/group', avatarUpload.single('icon'), createGroup);
router.get('/:id', getConversation);
router.put('/:id', avatarUpload.single('icon'), updateGroup);
router.post('/:id/members', addMembers);
router.delete('/:id/members/:userId', removeMember);
router.put('/:id/members/:userId/promote', promoteMember);
router.post('/:id/mute', muteConversation);
router.delete('/:id/mute', unmuteConversation);
router.get('/:id/media', getMediaGallery);

module.exports = router;
