import { z } from 'zod'
import { openSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import { CrmFieldDefinitionSchema } from '@nessie/schemas'

export const CRM_CONFIRMATION_PURPOSE = 'comms.crm.confirmation'
const Pending = z.object({ scope: z.object({ kind: z.enum(['contacts', 'businesses', 'objects']),
  provider: z.literal('deepcrm'), teamId: z.string(), objectId: z.string().optional() }),
organizationId: z.string(), actorId: z.string(), subject: z.string(), expires: z.number(),
authorityVersion: z.string(), schemaVersion: z.string(), createAttemptId: z.string().uuid().optional(),
createInputHash: z.string().optional(),
operation: z.enum(['create', 'update', 'define', 'edit', 'archive', 'delete', 'restore']), recordId: z.string().optional(),
authorityHash: z.string().optional(), recordVersion: z.string().optional(),
canonicalValues: z.record(z.unknown()).optional(), canonicalField: CrmFieldDefinitionSchema.optional(),
canonicalObject: z.object({ id: z.string(), type: z.string() }).optional(), fieldKeys: z.array(z.string()),
challengeMessage: z.string().optional(), tool: z.string(), args: z.record(z.unknown()), requestState: z.string() })
export type CrmConfirmation = z.infer<typeof Pending>
export type CrmFinishInput = Pick<CrmConfirmation, 'operation' | 'schemaVersion' | 'fieldKeys' | 'recordId'
  | 'canonicalValues' | 'canonicalField' | 'canonicalObject' | 'createAttemptId' | 'createInputHash' | 'authorityHash' | 'recordVersion'>
export const readCrmConfirmation = (key: EncryptionKeyRingInput, token: string): CrmConfirmation =>
  Pending.parse(JSON.parse(openSecret(key, token, CRM_CONFIRMATION_PURPOSE)))
