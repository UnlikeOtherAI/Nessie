import type {
  CrmObjectIdentity,
  CrmRelationIdentity,
  CrmObjectDefinition,
  CrmRelatedRecord,
  CrmCapabilitySchema,
  ClientProfileMapping,
  ClientProfileRole,
  CrmWatchFeedSchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import type { McpToolCallContinuation } from '@nessie/mcp-client'
import type { CrmProviderMutation, CrmRecordProvider } from './provider.js'
import type { ProfileFieldSpec } from './profile-definitions.js'
import type { createDeepCrmJournal } from './deepcrm-journal.js'

export type CrmAuthorityCatalog = {
  objects: CrmObjectIdentity[]
  relations: CrmRelationIdentity[]
  schemaVersion: string
  capabilities: {
    records: z.infer<typeof CrmCapabilitySchema>
    objectDefinition: z.infer<typeof CrmCapabilitySchema>
    associationMetadata: z.infer<typeof CrmCapabilitySchema>
    associationWrite: z.infer<typeof CrmCapabilitySchema>
  }
}
export type CrmAuthorityProvider = {
  changes?: (recordId: string, cursor?: string) => Promise<z.infer<typeof CrmWatchFeedSchema>>
  journal?: ReturnType<typeof createDeepCrmJournal>
  catalog(): Promise<CrmAuthorityCatalog>
  record(objectId: string): Promise<CrmRecordProvider>
  defineObject(input: CrmObjectDefinition, idempotencyKey: string): Promise<CrmProviderMutation>
  defineProfileField(
    objectId: string,
    field: ProfileFieldSpec,
    mapping: ClientProfileMapping,
    idempotencyKey: string,
    part?: { stage: 'pair' | 'label' | 'limit'; targetRole: ClientProfileRole },
  ): Promise<CrmProviderMutation>
  relations(
    objectId: string,
    recordId: string,
    input: {
      relationId: string
      direction: 'from' | 'to'
      history?: boolean
      cursor?: string
      limit: number
    },
  ): Promise<{ records: CrmRelatedRecord[]; nextCursor: string | null }>
  mutateRelation(input: {
    relation: CrmRelationIdentity
    fromObjectId: string
    fromId: string
    toObjectId: string
    toId: string
    operation: 'link' | 'unlink'
    idempotencyKey: string
  }): Promise<CrmProviderMutation>
  continue?(
    tool: string,
    args: Record<string, unknown>,
    continuation: McpToolCallContinuation,
  ): Promise<CrmProviderMutation>
}
