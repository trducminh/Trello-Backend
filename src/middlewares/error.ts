import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError, ERROR_STATUS, type ErrorCode } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { auditFailure } from './audit.js';

function send(res: Response, code: ErrorCode, message: string, details?: unknown) {
  res.status(ERROR_STATUS[code]).json({ error: details === undefined ? { code, message } : { code, message, details } });
}

export function notFoundHandler(_req: Request, res: Response) {
  send(res, 'NOT_FOUND', 'Route not found');
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (err instanceof AppError) {
    void auditFailure(req, err.code);
    return send(res, err.code, err.message, err.details);
  }
  if (err instanceof ZodError) {
    return send(res, 'VALIDATION_ERROR', 'Invalid request', err.flatten());
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') return send(res, 'PAYLOAD_TOO_LARGE', 'File exceeds 10 MB');
    return send(res, 'VALIDATION_ERROR', err.message);
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025' || err.code === 'P2023') return send(res, 'NOT_FOUND', 'Resource not found');
    if (err.code === 'P2002') return send(res, 'CONFLICT', 'Resource already exists');
    if (err.code === 'P2003') return send(res, 'VALIDATION_ERROR', 'Related resource does not exist');
  }
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.too.large') return send(res, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  if (e?.type === 'entity.parse.failed') return send(res, 'VALIDATION_ERROR', 'Malformed JSON body');

  logger.error({ err, path: req.path }, 'unhandled error');
  void auditFailure(req, 'INTERNAL');
  send(res, 'INTERNAL', 'Internal server error');
}
