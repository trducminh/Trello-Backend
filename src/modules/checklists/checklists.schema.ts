import { z } from 'zod';

export const checklistSchema = z.object({ title: z.string().trim().min(1).max(200) });

export const createItemSchema = z.object({ content: z.string().trim().min(1).max(500) });

export const updateItemSchema = z
  .object({ content: z.string().trim().min(1).max(500).optional(), isCompleted: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');
