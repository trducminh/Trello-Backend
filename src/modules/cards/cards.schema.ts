import { z } from 'zod';

export const createCardSchema = z.object({ title: z.string().trim().min(1).max(500) });

export const updateCardSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(20000).nullable().optional(),
    dueDate: z.string().datetime({ offset: true }).nullable().optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const moveCardSchema = z.object({
  toListId: z.string().uuid(),
  prevId: z.string().uuid().nullish(),
  nextId: z.string().uuid().nullish(),
});

export const archiveCardSchema = z.object({ isArchived: z.boolean() });

export const cardMemberSchema = z.object({ userId: z.string().uuid() });

export const cardLabelSchema = z.object({ labelId: z.string().uuid() });
