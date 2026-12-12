import { z } from 'zod'
import { CrmWriteScopeSchema } from './comms-crm-records.js'

export const CrmJournalEntrySchema = z.object({
  id: z.string(),
  objectId: z.string().optional(),
  kind: z.enum(['activity', 'note']),
  activityKind: z.string().nullable(),
  occurredAt: z.string().datetime({ offset: true }),
  title: z.string().nullable(),
  body: z.string().nullable(),
  redacted: z.boolean(),
})
export const CrmJournalPageSchema = z.object({
  items: z.array(CrmJournalEntrySchema).max(100),
  nextCursor: z.string().nullable(),
})
export const CrmJournalQuerySchema = z.object({
  cursor: z.string().max(8192).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict()
export const CrmJournalInputSchema = z.object({
  kind: z.enum(['note', 'call', 'meeting', 'email', 'message', 'custom']),
  title: z.string().trim().min(1).max(300),
  body: z.string().trim().max(100_000),
  occurredAt: z.string().datetime({ offset: true }),
  idempotencyKey: z.string().uuid(),
}).strict().refine(value => value.kind !== 'note' || value.body.length > 0, { path: ['body'] })
export const CrmJournalWriteSchema = CrmWriteScopeSchema.extend({ entry: CrmJournalInputSchema }).strict()
export const CrmRelationshipContextSchema = z.object({
  items: z.array(z.object({
    linkId: z.string(),
    objectId: z.string(),
    recordId: z.string(),
    displayName: z.string(),
    relationship: z.string(),
  })).max(100),
  nextCursor: z.string().nullable(),
})
export type CrmJournalEntry = z.infer<typeof CrmJournalEntrySchema>
export type CrmJournalInput = z.infer<typeof CrmJournalInputSchema>
export type CrmJournalPage = z.infer<typeof CrmJournalPageSchema>
export type CrmRelationshipContext = z.infer<typeof CrmRelationshipContextSchema>
