import { Client } from 'minio';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export const minio = new Client({
  endPoint: env.MINIO_ENDPOINT,
  port: env.MINIO_PORT,
  useSSL: env.MINIO_USE_SSL,
  accessKey: env.MINIO_ACCESS_KEY,
  secretKey: env.MINIO_SECRET_KEY,
});

export const bucket = env.MINIO_BUCKET;

export async function ensureBucket() {
  try {
    const exists = await minio.bucketExists(bucket);
    if (!exists) {
      await minio.makeBucket(bucket);
      logger.info({ bucket }, 'minio bucket created');
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'minio unavailable at boot');
  }
}

export function safeFileName(name: string) {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(-100);
  return cleaned || 'file';
}
