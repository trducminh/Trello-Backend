import { logActivity } from '../../lib/activity.js';
import { toUser, userSelect } from '../../lib/dto.js';
import { forbidden, notFound } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { bucket, minio } from '../../lib/minio.js';
import { prisma } from '../../lib/prisma.js';
import { storeUpload } from '../../lib/upload.js';

const shape = (a: {
  id: string;
  fileName: string;
  size: number;
  mimeType: string;
  createdAt: Date;
  uploadedBy: Parameters<typeof toUser>[0];
}) => ({
  id: a.id,
  fileName: a.fileName,
  size: a.size,
  mimeType: a.mimeType,
  createdAt: a.createdAt.toISOString(),
  uploadedBy: toUser(a.uploadedBy),
});

export const attachmentsService = {
  async upload({ userId, boardId }: { userId: string; boardId: string }, cardId: string, file: Express.Multer.File | undefined) {
    const stored = await storeUpload(`attachments/${cardId}`, file);
    const a = await prisma.attachment.create({
      data: { cardId, ...stored, uploadedById: userId },
      include: { uploadedBy: { select: userSelect } },
    });
    await logActivity({ actorId: userId, boardId, cardId, action: 'attachment.added', meta: { attachmentId: a.id, fileName: a.fileName } });
    return shape(a);
  },

  async download(id: string) {
    const a = await prisma.attachment.findUnique({ where: { id } });
    if (!a) throw notFound('Attachment');
    const stream = await minio.getObject(bucket, a.objectKey);
    return { stream, attachment: a };
  },

  async remove(id: string, userId: string, isBoardAdmin: boolean) {
    const a = await prisma.attachment.findUnique({ where: { id } });
    if (!a) throw notFound('Attachment');
    if (a.uploadedById !== userId && !isBoardAdmin) throw forbidden('Only the uploader or a board admin can delete');
    await prisma.attachment.delete({ where: { id } });
    minio.removeObject(bucket, a.objectKey).catch((err) => logger.warn({ err }, 'attachment object cleanup failed'));
  },
};
