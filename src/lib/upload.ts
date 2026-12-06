import multer from 'multer';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const uploadSingle = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
}).single('file');
