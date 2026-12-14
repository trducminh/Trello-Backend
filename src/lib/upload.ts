import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { Response } from 'express';
import multer from 'multer';
import { AppError } from './http.js';
import { bucket, minio, safeFileName } from './minio.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const uploadSingle = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
}).single('file');

// busboy hands us the multipart filename as latin1; recover UTF-8 names (e.g. Vietnamese) when valid.
export function decodeFileName(name: string) {
  const utf8 = Buffer.from(name, 'latin1').toString('utf8');
  return utf8.includes('�') ? name : utf8;
}

/** Stores an uploaded file under `prefix` and returns the columns shared by attachment tables. */
export async function storeUpload(prefix: string, file: Express.Multer.File | undefined) {
  if (!file) throw new AppError('VALIDATION_ERROR', 'Missing file field "file"');
  const fileName = decodeFileName(file.originalname).slice(0, 255) || 'file';
  const mimeType = file.mimetype || 'application/octet-stream';
  const objectKey = `${prefix}/${randomUUID()}-${safeFileName(fileName)}`;
  await minio.putObject(bucket, objectKey, file.buffer, file.size, { 'Content-Type': mimeType });
  return { fileName, mimeType, objectKey, size: file.size };
}

const asciiFallback = (name: string) => name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');

export function sendDownload(res: Response, stream: Readable, file: { fileName: string; mimeType: string; size: number }) {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', String(file.size));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiFallback(file.fileName)}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store');
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
