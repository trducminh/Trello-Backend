import { z } from 'zod';

export const createBoardSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).nullish(),
  background: z.string().trim().max(200).nullish(),
});

export const updateBoardSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(2000).nullish(),
    background: z.string().trim().max(200).nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const archiveSchema = z.object({ isArchived: z.boolean() });

export const listBoardsQuery = z.object({
  archived: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const boardMemberSchema = z.object({ role: z.enum(['ADMIN', 'MEMBER']) });

export const priorityEnum = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

const optionalUuid = z.string().uuid().optional();

const dropEmpty = (v: unknown) =>
  v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined))
    : v;

export const searchQuery = z.preprocess(
  dropEmpty,
  z.object({
    q: z.string().trim().max(200).optional(),
    memberId: optionalUuid,
    labelId: optionalUuid,
    listId: optionalUuid,
    priority: priorityEnum.optional(),
    due: z.enum(['overdue', 'today', 'week', 'none']).optional(),
  }),
);
