import { z } from 'zod';

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(254);

export const password = z.string().min(8, 'Password must be at least 8 characters').max(128);

export const registerSchema = z.object({
  fullName: z.string().trim().min(1).max(100),
  email,
  password,
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
});

export const tokenQuerySchema = z.object({ token: z.string().min(1).max(256) });

export const forgotSchema = z.object({ email });

export const resetSchema = z.object({ token: z.string().min(1).max(256), newPassword: password });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});
