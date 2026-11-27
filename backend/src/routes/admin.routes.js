const router = require('express').Router();
const { authenticate, requireAdmin } = require('../middleware/auth');
const {
  getAllUsers, createUser, updateUser, deleteUser,
  getChildApprovals, approveChildContact, revokeChildContact,
} = require('../controllers/admin.controller');

router.use(authenticate, requireAdmin);

router.get('/users', getAllUsers);
router.post('/users', createUser);
router.put('/users/:id', updateUser);
router.delete('/users/:id', deleteUser);
router.get('/child-approvals', getChildApprovals);
router.post('/child-approvals', approveChildContact);
router.delete('/child-approvals/:childId/:contactId', revokeChildContact);

module.exports = router;
