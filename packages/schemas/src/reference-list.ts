import { z } from 'zod'
import { CrmScopeParamsSchema } from './comms-crm-records.js'

const Kind = z.enum(['documents', 'email', 'crm'])
const Marker = z.object({ schemaVersion: z.literal(1), kind: Kind }).strict()
export type ReferenceListMarker = z.infer<typeof Marker>

/** Only this marker travels in transcripts, notifications or model history. */
export const readReferenceList = (metadata: unknown): ReferenceListMarker | null => {
  const parsed = z.object({ referenceList: Marker }).safeParse(metadata)
  return parsed.success ? parsed.data.referenceList : null
}

const ids = z.array(z.string().uuid()).max(20)
export const StoredReferenceListSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('documents'), publishedOnly: z.boolean(), pageIds: ids }).strict(),
  z.object({ kind: z.literal('email'), mailboxId: z.string().uuid(), agentId: z.string().uuid(), messageIds: ids }).strict(),
  z.object({ kind: z.literal('crm'), records: z.array(CrmScopeParamsSchema.extend({
    authorityId: z.string().min(1), authorityVersion: z.string().min(1), recordId: z.string().min(1).max(200),
  })).max(20) }).strict(),
])
export type StoredReferenceList = z.infer<typeof StoredReferenceListSchema>
/** Scope IDs are returned only for visible rows, to match directory change notifications. */
export type ReferenceListRow = { id: string; title: string; spaceId?: string; agentId?: string }
export type ReferenceListDetail = ReferenceListRow & (
  | { kind: 'documents'; spaceId: string; text: string }
  | { kind: 'email'; agentId: string; conversationId: string; text: string }
  | { kind: 'crm'; scope: z.infer<typeof CrmScopeParamsSchema>; fields: { label: string; value: unknown }[] }
)
