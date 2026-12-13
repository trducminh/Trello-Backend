import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { uploadSingle } from '../../lib/upload.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { broadcast } from '../../middlewares/boardChange.js';
import { attachmentsService } from './attachments.service.js';

const asciiFallback = (name: string) => name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');

// Mounted behind requireAuth in app.ts.
export const attachmentsRouter = Router();

attachmentsRouter.post('/cards/:id/attachments', loadBoardAccess('card'), uploadSingle, async (req, res) => {
  const ctx = { userId: currentUserId(req), boardId: boardAccessOf(req).boardId };
  const attachment = await attachmentsService.upload(ctx, param(req), req.file);
  broadcast(req, 'attachment', 'created', attachment.id);
  ok(res, attachment, 201);
});

attachmentsRouter.get('/attachments/:id/download', loadBoardAccess('attachment'), async (req, res) => {
  const { stream, attachment } = await attachmentsService.download(param(req));
  res.setHeader('Content-Type', attachment.mimeType);
  res.setHeader('Content-Length', String(attachment.size));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiFallback(attachment.fileName)}"; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store');
  stream.on('error', () => res.destroy());
  stream.pipe(res);
});

attachmentsRouter.delete('/attachments/:id', loadBoardAccess('attachment'), async (req, res) => {
  await attachmentsService.remove(param(req), currentUserId(req), boardAccessOf(req).role === 'ADMIN');
  broadcast(req, 'attachment', 'deleted', param(req));
  noContent(res);
});
