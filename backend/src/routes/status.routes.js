const router = require('express').Router();
const { authenticate, validate } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { createStatusSchema } = require('../utils/validators');
const {
  getStatuses, createStatus, viewStatus, getStatusViews, deleteStatus,
} = require('../controllers/status.controller');

router.use(authenticate);

router.get('/', getStatuses);
router.post('/', upload.single('media'), validate(createStatusSchema), createStatus);
router.post('/:id/view', viewStatus);
router.get('/:id/views', getStatusViews);
router.delete('/:id', deleteStatus);

module.exports = router;
