import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { McpToolCallContinuation } from '@nessie/mcp-client'
import type { CrmField, CrmFieldDefinition, CrmRecord } from '@nessie/schemas'

export class CrmRecordError extends Error {
  constructor(public readonly status: number, public readonly code: string) { super(code) }
}
export type CrmProviderSchema = {
  objectType: string; nameField: string; schemaVersion: string; fields: CrmField[]
}
export type CrmProviderMutation =
  | { state: 'done'; recordId?: string }
  | { state: 'approval_required' }
  | { state: 'confirmation'; message: string; tool: string; args: Record<string, unknown>; requestState: string }
export type CrmRecordProvider = {
  schema(): Promise<CrmProviderSchema>
  list(input: { query?: string; cursor?: string; limit: number }): Promise<{
    records: CrmRecord[]; nextCursor: string | null
  }>
  get(id: string): Promise<CrmRecord>
  create(values: Record<string, unknown>): Promise<CrmProviderMutation>
  update(id: string, values: Record<string, unknown>, version: string | null): Promise<CrmProviderMutation>
  defineField(field: CrmFieldDefinition): Promise<CrmProviderMutation>
  updateField(field: CrmFieldDefinition, optionsChanged?: boolean): Promise<CrmProviderMutation>
  archiveField(key: string): Promise<CrmProviderMutation>
  continue?(tool: string, args: Record<string, unknown>,
    continuation: McpToolCallContinuation): Promise<CrmProviderMutation>
}
export const schemaFingerprint = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Null clears; absence is never a write. Derived and redacted values cannot be edited. */
export const validateCrmValues = (
  schema: CrmProviderSchema, values: Record<string, unknown>, record?: CrmRecord,
): void => {
  for (const [key, value] of Object.entries(values)) {
    const field = schema.fields.find((candidate) => candidate.key === key)
    if (!field || field.readOnly || record?.redactedKeys.includes(key)) {
      throw new CrmRecordError(400, 'CRM_FIELD_NOT_WRITABLE')
    }
    if (value === null) {
      if (field.required) throw new CrmRecordError(400, 'CRM_FIELD_REQUIRED')
      continue
    }
    const supplied = field.multiple ? value : [value]
    if (!Array.isArray(supplied) || supplied.length > 200 || (field.required && supplied.length === 0)) {
      throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
    }
    for (const item of supplied) {
      const valid = field.type === 'number' ? typeof item === 'number' && Number.isFinite(item)
        : field.type === 'boolean' ? typeof item === 'boolean'
          : typeof item === 'string' && item.length <= 4000
            && (!field.required || Boolean(item.trim()))
            && (field.type !== 'select' || field.options.some((option) => option.value === item))
      const formatValid = typeof item !== 'string' || (field.type === 'email'
        ? z.string().email().safeParse(item).success
        : field.type === 'url' ? z.string().url().safeParse(item).success
          : field.type === 'date' ? /^\d{4}-\d{2}-\d{2}$/.test(item)
            && Number.isFinite(Date.parse(item)) && new Date(item).toISOString().slice(0, 10) === item
            : field.type === 'datetime' ? z.string().datetime({ offset: true }).safeParse(item).success : true)
      if (!valid || !formatValid) throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
    }
  }
  if (!record) {
    for (const field of schema.fields) {
      if (field.required && !field.readOnly && !field.hasDefault && !Object.hasOwn(values, field.key)) {
        throw new CrmRecordError(400, 'CRM_FIELD_REQUIRED')
      }
    }
  }
}
