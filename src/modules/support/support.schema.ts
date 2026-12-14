import { z } from 'zod';
import { pageQuery } from '../admin/admin.schema.js';
import { priorityEnum } from '../boards/boards.schema.js';

const typeEnum = z.enum(['TECHNICAL', 'ACCOUNT', 'FEATURE', 'OTHER']);
const statusEnum = z.enum(['PENDING', 'IN_PROGRESS', 'WAITING', 'RESOLVED']);
/** PENDING means "nobody has picked it up", so a ticket never goes back to it. */
const nextStatusEnum = z.enum(['IN_PROGRESS', 'WAITING', 'RESOLVED']);

export const createTicketSchema = z.object({
  title: z.string().trim().min(1).max(200),
  type: typeEnum,
  description: z.string().trim().min(1).max(5000),
  priority: priorityEnum.default('MEDIUM'),
});

export const replySchema = z.object({ content: z.string().trim().min(1).max(5000), status: nextStatusEnum.optional() });

export const updateTicketSchema = z
  .object({ status: nextStatusEnum.optional(), priority: priorityEnum.optional() })
  .refine((v) => v.status || v.priority, 'At least one field is required');

export const myTicketsQuery = pageQuery.omit({ q: true }).extend({ status: statusEnum.optional() });

export const ticketsQuery = pageQuery.extend({
  status: statusEnum.optional(),
  priority: priorityEnum.optional(),
  type: typeEnum.optional(),
});

export const attachmentQuery = z.object({ messageId: z.string().uuid().optional() });

export type CreateTicket = z.infer<typeof createTicketSchema>;
export type TicketsQuery = z.infer<typeof ticketsQuery>;
export type NextStatus = z.infer<typeof nextStatusEnum>;
export type UpdateTicket = z.infer<typeof updateTicketSchema>;
