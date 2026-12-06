import { z } from 'zod';

export const createListSchema = z.object({ name: z.string().trim().min(1).max(100) });

export const updateListSchema = z
  .object({ name: z.string().trim().min(1).max(100).optional(), isDone: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const moveListSchema = z.object({
  prevId: z.string().uuid().nullish(),
  nextId: z.string().uuid().nullish(),
});

export const archiveListSchema = z.object({ isArchived: z.boolean() });
