const multer = require('multer');
const path = require('path');
const fs = require('fs');

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
const ALLOWED_AUDIO_TYPES = ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/m4a', 'audio/aac', 'audio/webm'];
const ALLOWED_FILE_TYPES = ['application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain'];

const ALL_ALLOWED = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES, ...ALLOWED_AUDIO_TYPES, ...ALLOWED_FILE_TYPES];

// ─── Cloudinary storage (production) ────────────────────────────────────────
let cloudinaryStorage = null;
if (process.env.CLOUDINARY_URL || process.env.CLOUDINARY_CLOUD_NAME) {
  try {
    const cloudinary = require('cloudinary').v2;
    const { CloudinaryStorage } = require('multer-storage-cloudinary');

    cloudinaryStorage = new CloudinaryStorage({
      cloudinary,
      params: async (req, file) => {
        let folder = 'familychat/files';
        let resource_type = 'auto';

        if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
          folder = 'familychat/images';
          resource_type = 'image';
        } else if (ALLOWED_VIDEO_TYPES.includes(file.mimetype)) {
          folder = 'familychat/videos';
          resource_type = 'video';
        } else if (ALLOWED_AUDIO_TYPES.includes(file.mimetype)) {
          folder = 'familychat/audio';
          resource_type = 'video'; // Cloudinary uses 'video' resource_type for audio
        }

        return { folder, resource_type, use_filename: false };
      },
    });

    console.log('✓ Cloudinary storage configured');
  } catch (err) {
    console.warn('⚠ Cloudinary not available, falling back to disk storage:', err.message);
  }
}

// ─── Disk storage (local / fallback) ────────────────────────────────────────
const uploadDir = path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const diskStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    let subDir = 'files';
    if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) subDir = 'images';
    else if (ALLOWED_VIDEO_TYPES.includes(file.mimetype)) subDir = 'videos';
    else if (ALLOWED_AUDIO_TYPES.includes(file.mimetype)) subDir = 'audio';

    const dest = path.join(uploadDir, subDir);
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    cb(null, dest);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});

// ─── Active storage (Cloudinary preferred, disk as fallback) ─────────────────
const storage = cloudinaryStorage || diskStorage;

const fileFilter = (req, file, cb) => {
  if (ALL_ALLOWED.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`File type ${file.mimetype} not allowed`), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: parseInt(process.env.MAX_FILE_SIZE) || 52428800 }, // 50 MB
});

const avatarUpload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    ALLOWED_IMAGE_TYPES.includes(file.mimetype)
      ? cb(null, true)
      : cb(new Error('Images only for avatars'), false);
  },
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
});

/**
 * Resolve the public URL for an uploaded file.
 * Works with both Cloudinary (req.file.path = full https:// URL)
 * and local disk storage (reconstructed from destination + filename).
 */
const getFileUrl = (file) => {
  if (!file) return null;
  // Cloudinary sets file.path to the full HTTPS delivery URL
  if (file.path && /^https?:\/\//.test(file.path)) return file.path;
  // Local disk — reconstruct from destination + filename
  const subDir = file.destination
    ? file.destination.replace(/\\/g, '/').split('/uploads/')[1] || 'misc'
    : 'misc';
  return `/uploads/${subDir}/${file.filename}`;
};

module.exports = { upload, avatarUpload, getFileUrl };
