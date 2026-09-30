import { z } from 'zod'
import type {
  HubSpotSyncGroup,
  HubSpotSyncRecord,
  HubSpotSyncSchemas,
  HubSpotSyncSide,
} from '@nessie/schemas'

export class HubSpotSyncError extends Error {
  constructor(
    public readonly code: string,
    public readonly status = 409,
    public readonly retryAfterSeconds?: number,
  ) {
    super(code)
  }
}
export const OBJECT_TYPES: Record<HubSpotSyncGroup, string> = {
  contacts: 'person',
  companies: 'company',
  deals: 'deal',
  tickets: 'ticket',
  tasks: 'task',
  notes: 'note',
  calls: 'activity',
  meetings: 'activity',
  emails: 'activity',
}
export const ACTIVITY_KINDS: Partial<Record<HubSpotSyncGroup, string>> = {
  emails: 'email',
  calls: 'call',
  meetings: 'meeting',
}
export const otherSide = (side: HubSpotSyncSide): HubSpotSyncSide =>
  side === 'hubspot' ? 'deepcrm' : 'hubspot'
export const isActivity = (group: HubSpotSyncGroup): boolean => Boolean(ACTIVITY_KINDS[group])
export const REFERENCE_ATTRIBUTE = 'hubspot_sync_id'
export const HUBSPOT_REFERENCE = 'nessie_deepcrm_id'
export type SchemaField = HubSpotSyncSchemas['groups'][number]['deepcrm'][number]
export type SyncRecord = HubSpotSyncRecord & {
  side: HubSpotSyncSide
  redacted: string[]
  raw: Record<string, unknown>
}
export type SyncPage = { records: SyncRecord[]; nextCursor: string | null }
export type SyncProvider = {
  side: HubSpotSyncSide
  schema(group: HubSpotSyncGroup): Promise<SchemaField[]>
  list(group: HubSpotSyncGroup, fields: string[], cursor?: string): Promise<SyncPage>
  get(group: HubSpotSyncGroup, id: string, fields: string[]): Promise<SyncRecord | null>
  search(group: HubSpotSyncGroup, query: string, fields: string[]): Promise<SyncPage>
  find(group: HubSpotSyncGroup, property: string, value: string, fields: string[]): Promise<SyncPage>
  prepareReference(group: HubSpotSyncGroup): Promise<void>
  create(
    group: HubSpotSyncGroup,
    values: Record<string, unknown>,
    reference: string,
    operationKey: string,
    about: Array<{ group: HubSpotSyncGroup; id: string }>,
  ): Promise<SyncRecord>
  update(
    group: HubSpotSyncGroup,
    record: SyncRecord,
    values: Record<string, unknown>,
    operationKey: string,
  ): Promise<SyncRecord>
  associations(group: HubSpotSyncGroup, id: string): Promise<Array<{ group: HubSpotSyncGroup; id: string }>>
  link(
    from: { group: HubSpotSyncGroup; id: string },
    to: { group: HubSpotSyncGroup; id: string },
  ): Promise<void>
}
export const DeepCrmRecordSchema = z
  .object({
    id: z.string().uuid(),
    object_type: z.string(),
    display_name: z.string(),
    data: z.record(z.unknown()),
    version: z.number().int().positive(),
    visibility: z.string(),
    redacted_attributes: z.array(z.string()),
  })
  .passthrough()
export const HubSpotRecordSchema = z
  .object({
    id: z.string().min(1),
    properties: z.record(z.string().nullable()),
    updatedAt: z.string(),
    archived: z.boolean().optional(),
  })
  .passthrough()
export const exposedRecord = (record: SyncRecord): HubSpotSyncRecord => ({
  id: record.id,
  label: record.label,
  stamp: record.stamp,
  values: record.values,
  ...(record.visibility ? { visibility: record.visibility } : {}),
  ...(record.companies ? { companies: record.companies } : {}),
})
