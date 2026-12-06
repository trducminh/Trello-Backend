import { z } from 'zod';

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).nullish(),
});

export const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(1000).nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const memberRoleSchema = z.enum(['ADMIN', 'MEMBER']);

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: memberRoleSchema.default('MEMBER'),
});

export const updateMemberSchema = z.object({ role: memberRoleSchema });
