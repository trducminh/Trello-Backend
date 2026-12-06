import { z } from 'zod';

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #RRGGBB');

export const createLabelSchema = z.object({ name: z.string().trim().max(50).default(''), color: hexColor });

export const updateLabelSchema = z
  .object({ name: z.string().trim().max(50).optional(), color: hexColor.optional() })
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');
