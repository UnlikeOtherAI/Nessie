import { z } from 'zod'

const NativeId = z.string().min(1).max(200)
export const FinanceClientRoleSchema = z.enum(['business', 'person'])
/** Identity only. Observed authority/schema/record revisions never belong in this tuple. */
export const FinanceClientRefSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  provider: z.literal('deepcrm'),
  authorityBindingId: z.string().uuid(),
  nativeObjectId: NativeId,
  nativeRecordId: NativeId,
}).strict()
export const FinanceClientBindingSchema = FinanceClientRefSchema.omit({ nativeObjectId: true,
  nativeRecordId: true }).extend({ authorityId: z.string().uuid(), namespaceId: z.string().uuid() }).strict()
export const FinanceClientFailureStateSchema = z.enum(['unconfigured', 'unsupported', 'denied',
  'unavailable', 'schema_mismatch', 'binding_changed', 'not_found', 'source_changed', 'invalid_cursor'])
export const FinanceClientErrorDetailsSchema = z.object({ state: FinanceClientFailureStateSchema,
  namespaceId: z.string().uuid().optional() }).strict()
export const FinanceClientRoleCapabilitySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), role: FinanceClientRoleSchema, nativeObjectId: NativeId,
    objectType: NativeId, label: z.string(), schemaVersion: z.string() }).strict(),
  z.object({ state: FinanceClientFailureStateSchema, role: FinanceClientRoleSchema,
    code: z.string() }).strict(),
])
export const FinanceClientProvenanceSchema = z.object({ source: z.literal('deepcrm'),
  authorityVersion: z.string(), catalogSchemaVersion: z.string(), observedAt: z.string().datetime(),
  visibility: z.literal('current_viewer'), financialRecords: z.literal('unavailable') }).strict()
export const FinanceClientCapabilitiesSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), binding: FinanceClientBindingSchema,
    roles: z.array(FinanceClientRoleCapabilitySchema).length(2),
    provenance: FinanceClientProvenanceSchema }).strict(),
  z.object({ state: FinanceClientFailureStateSchema, code: z.string(),
    namespaceId: z.string().uuid().optional() }).strict(),
])
/** Read-only disambiguation; no arbitrary CRM values, relationships or monetary observations. */
export const FinanceClientContactFieldSchema = z.object({ key: NativeId, label: z.string(),
  type: z.enum(['email', 'phone']), value: z.union([z.string(), z.array(z.string())]) }).strict()
export const FinanceClientRecordSchema = z.object({ reference: FinanceClientRefSchema,
  role: FinanceClientRoleSchema, displayName: z.string().nullable(),
  contactFields: z.array(FinanceClientContactFieldSchema),
  redactedKeys: z.array(z.string()), schemaVersion: z.string(), recordVersion: z.string().nullable(),
}).strict()
export const FinanceClientPageSchema = z.object({ binding: FinanceClientBindingSchema,
  records: z.array(FinanceClientRecordSchema).max(100), nextCursor: z.string().nullable(),
  coverage: z.enum(['page', 'exhausted']), provenance: FinanceClientProvenanceSchema }).strict()
export const FinanceClientResolutionSchema = z.object({ client: FinanceClientRecordSchema,
  binding: FinanceClientBindingSchema, provenance: FinanceClientProvenanceSchema }).strict()
export const FinanceClientSearchQuerySchema = z.object({ role: FinanceClientRoleSchema,
  authorityBindingId: z.string().uuid(), query: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().min(1).max(8192).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25) }).strict()
/** Scope comes from the original human; callers must name the exact current binding and role object. */
export const FinanceClientCreateAdmissionQuerySchema = z.object({ role: FinanceClientRoleSchema,
  authorityBindingId: z.string().uuid(), nativeObjectId: NativeId }).strict()
/** Request-start-bounded form-entry observation, never a write grant or reusable authorization token. */
export const FinanceClientCreateAdmissionSchema = z.object({ binding: FinanceClientBindingSchema,
  principalId: z.string().uuid(), role: FinanceClientRoleSchema, nativeObjectId: z.string().uuid(),
  objectType: NativeId, schemaVersion: z.string(), nativeSchemaVersion: z.number().int().nonnegative(),
  create: z.enum(['allowed', 'approval_required', 'denied']),
  observedAt: z.string().datetime({ offset: true }), provenance: FinanceClientProvenanceSchema }).strict()
export const FinanceClientResolveQuerySchema = FinanceClientRefSchema
export const FinanceClientNamespaceTransitionSchema = z.object({ expectedNamespaceId: z.string().uuid(),
  endpoint: z.string().url().max(4096),
  confirmed: z.literal(true) }).strict()
export const FinanceClientNamespaceSchema = z.object({ namespaceId: z.string().uuid() }).strict()
export type FinanceClientRef = z.infer<typeof FinanceClientRefSchema>
export type FinanceClientBinding = z.infer<typeof FinanceClientBindingSchema>
export type FinanceClientRole = z.infer<typeof FinanceClientRoleSchema>
export type FinanceClientFailureState = z.infer<typeof FinanceClientFailureStateSchema>
export type FinanceClientRoleCapability = z.infer<typeof FinanceClientRoleCapabilitySchema>
export type FinanceClientCapabilities = z.infer<typeof FinanceClientCapabilitiesSchema>
export type FinanceClientRecord = z.infer<typeof FinanceClientRecordSchema>
export type FinanceClientSearchQuery = z.infer<typeof FinanceClientSearchQuerySchema>
export type FinanceClientPage = z.infer<typeof FinanceClientPageSchema>
export type FinanceClientResolution = z.infer<typeof FinanceClientResolutionSchema>
export type FinanceClientProvenance = z.infer<typeof FinanceClientProvenanceSchema>
export type FinanceClientContactField = z.infer<typeof FinanceClientContactFieldSchema>
export type FinanceClientErrorDetails = z.infer<typeof FinanceClientErrorDetailsSchema>
export type FinanceClientNamespaceTransition = z.infer<typeof FinanceClientNamespaceTransitionSchema>
export type FinanceClientCreateAdmissionQuery = z.infer<typeof FinanceClientCreateAdmissionQuerySchema>
export type FinanceClientCreateAdmission = z.infer<typeof FinanceClientCreateAdmissionSchema>
