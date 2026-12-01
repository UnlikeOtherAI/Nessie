import { createHash } from 'node:crypto'
import type { McpToolCallContinuation } from '@nessie/mcp-client'
import {
  clientFieldValueEditable,
  clientFieldValueValid,
  type CrmBulkTask,
  type CrmField,
  type CrmFieldDefinition,
  type CrmRecord,
} from '@nessie/schemas'

export class CrmRecordError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly createAttemptState?: 'not_applied',
    /** The bulk row that was refused before anything was sent. */
    public readonly rowIndex?: number,
  ) {
    super(code)
  }
}
export type CrmProviderSchema = {
  objectId: string
  objectType: string
  nameField: string
  schemaVersion: string
  fields: CrmField[]
}
/** A current native policy observation; never a durable grant or submitted-value admission. */
export type CrmProviderCreateAdmission = {
  objectId: string
  schemaVersion: number
  create: 'allowed' | 'approval_required' | 'denied'
  observedAt: string
}
export type CrmProviderMutation =
  | { state: 'done'; recordId?: string; objectId?: string; relationIds?: string[] }
  | { state: 'approval_required' }
  | {
      state: 'confirmation'
      message: string
      tool: string
      args: Record<string, unknown>
      requestState: string
    }
export type CrmRecordProvider = {
  schema(): Promise<CrmProviderSchema>
  createAdmission?(): Promise<CrmProviderCreateAdmission>
  list(input: { query?: string; cursor?: string; limit: number; recordState?: 'active' | 'deleted' }): Promise<{
    records: CrmRecord[]
    nextCursor: string | null
  }>
  get(id: string, options?: { includeDeleted?: boolean }): Promise<CrmRecord>
  delete(id: string, version: string): Promise<CrmProviderMutation>
  restore(id: string): Promise<CrmProviderMutation>
  create(values: Record<string, unknown>, idempotencyKey?: string): Promise<CrmProviderMutation>
  update(id: string, values: Record<string, unknown>, version: string | null): Promise<CrmProviderMutation>
  defineField(field: CrmFieldDefinition): Promise<CrmProviderMutation>
  updateField(field: CrmFieldDefinition, optionsChanged?: boolean): Promise<CrmProviderMutation>
  archiveField(key: string): Promise<CrmProviderMutation>
  /** Queue an upsert of many rows matched by one unique field; absent where the CRM has no bulk write. */
  bulkUpsert?(input: { matchField: string; rows: Record<string, unknown>[]; idempotencyKey: string;
    reason?: string }): Promise<CrmBulkTask>
  continue?(
    tool: string,
    args: Record<string, unknown>,
    continuation: McpToolCallContinuation,
  ): Promise<CrmProviderMutation>
}
export const schemaFingerprint = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Null clears; absence is never a write. Derived and redacted values cannot be edited. */
export const validateCrmValues = (
  schema: CrmProviderSchema,
  values: Record<string, unknown>,
  record?: CrmRecord,
): void => {
  for (const [key, value] of Object.entries(values)) {
    const nativeField = schema.fields.find((candidate) => candidate.key === key)
    const field = nativeField
      ? { ...nativeField, required: nativeField.required || nativeField.profileRequired === true }
      : undefined
    if (
      !field ||
      field.readOnly ||
      record?.redactedKeys.includes(key) ||
      (record && (field.immutableOnUpdate || !clientFieldValueEditable(field, record.values[key])))
    ) {
      throw new CrmRecordError(400, 'CRM_FIELD_NOT_WRITABLE')
    }
    if (value === null) {
      if (field.required) throw new CrmRecordError(400, 'CRM_FIELD_REQUIRED')
      continue
    }
    if (!clientFieldValueValid(field, value)) throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
  }
  if (!record) {
    for (const field of schema.fields) {
      if (
        (field.required || field.profileRequired) &&
        !field.readOnly &&
        !field.hasDefault &&
        !Object.hasOwn(values, field.key)
      ) {
        throw new CrmRecordError(400, 'CRM_FIELD_REQUIRED')
      }
    }
  }
}
