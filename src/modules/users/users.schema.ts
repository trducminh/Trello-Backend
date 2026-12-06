import { z } from 'zod';

export const updateMeSchema = z.object({ fullName: z.string().trim().min(1).max(100) });
