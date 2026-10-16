import { createHash } from 'node:crypto'
import type { McpToolResult } from '@nessie/mcp-client'
import { CommsCustomerImportPropertySchema, type CommsCustomerImportProperty } from '@nessie/schemas'
import { projectCustomerFields } from './customer-fields.js'
import { CustomerProviderError } from './customer-provider.js'
import { deepCrmObject as object, deepCrmString as string, deepCrmToolPayload as payload } from './deepcrm-data.js'
import { CustomerImportWriteError, type CustomerImportRefusal } from './customer-import/write-errors.js'
import type { CustomerImportProvider, CustomerImportProperties } from './customer-import/provider.js'

const supported = new Set(['text', 'personal_name', 'email', 'phone', 'number', 'date', 'datetime', 'boolean'])
const definiteRefusals = new Set(['POLICY_DENIED', 'APPROVAL_REQUIRED', 'UNKNOWN_OBJECT_TYPE', 'UNKNOWN_ATTRIBUTE',
  'ATTRIBUTE_ARCHIVED', 'ATTRIBUTE_READ_ONLY', 'VALIDATION_FAILED', 'VERSION_CONFLICT', 'DUPLICATE_FOUND',
  'SCHEMA_CONFLICT', 'TENANT_MISMATCH', 'ORIGIN_REJECTED', 'VISIBILITY_REJECTED', 'LIMIT_EXCEEDED'])
const denied = new Set(['POLICY_DENIED', 'FORBIDDEN', 'PERMISSION_DENIED', 'UNAUTHORIZED', 'TIER_DENIED', 'ACCESS_DENIED', 'EXPLICIT_ACCESS_REQUIRED'])
/** What each definite refusal of a record says about it; a conflict or a limit says nothing about the person. */
const refusals: Record<string, CustomerImportRefusal> = {
  APPROVAL_REQUIRED: 'approval',
  POLICY_DENIED: 'denied', TENANT_MISMATCH: 'denied', ORIGIN_REJECTED: 'denied', VISIBILITY_REJECTED: 'denied',
  UNKNOWN_OBJECT_TYPE: 'invalid', UNKNOWN_ATTRIBUTE: 'invalid', ATTRIBUTE_ARCHIVED: 'invalid',
  ATTRIBUTE_READ_ONLY: 'invalid', VALIDATION_FAILED: 'invalid',
}

/** Parse live metadata. Derived/system attributes can be displayed but never mapped. */
export const deepCrmImportProperties = (raw: unknown, input: {
  displayNameAttribute: string; emailAttribute?: string; phoneAttribute?: string
}): CustomerImportProperties => {
  const schema = object(raw)
  if (!Array.isArray(schema?.attributes) || schema.attributes.length > 1000) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid customer schema.')
  }
  const active = schema.attributes.filter((rawAttribute) => !object(rawAttribute)?.archived_at)
  const properties = active.map((rawAttribute): CommsCustomerImportProperty => {
    const attribute = object(rawAttribute)
    const config = object(attribute?.config)
    const providerType = string(attribute?.type) ?? 'unsupported'
    const key = string(attribute?.slug)
    const label = string(attribute?.name) ?? key
    const type = providerType === 'select' || providerType === 'status' ? 'enum'
      : supported.has(providerType) ? providerType : 'unsupported'
    const parsed = CommsCustomerImportPropertySchema.safeParse({
      key, label, type, providerType,
      fingerprint: createHash('sha256').update(JSON.stringify({ type: attribute?.type, config: attribute?.config,
        default: attribute?.default_value, required: attribute?.is_required, multi: attribute?.is_multi,
        source: attribute?.value_source, label })).digest('hex'),
      writable: attribute?.value_source === 'stored' && type !== 'unsupported',
      required: attribute?.is_required === true || key === input.displayNameAttribute,
      hasDefault: attribute?.default_value !== undefined && attribute.default_value !== null,
      multi: attribute?.is_multi === true,
      identity: key === input.emailAttribute ? 'email' : key === input.phoneAttribute ? 'phone' : null,
      isName: key === input.displayNameAttribute,
      ...(typeof config?.maxLength === 'number' ? { maxLength: config.maxLength } : {}),
      ...(typeof config?.min === 'number' ? { min: config.min } : {}),
      ...(typeof config?.max === 'number' ? { max: config.max } : {}),
      options: Array.isArray(config?.options) ? config.options.filter((entry) => object(entry)?.archived !== true)
        .map((entry) => ({ value: object(entry)?.id, label: object(entry)?.label })) : [],
    })
    if (!parsed.success) throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned unsupported property metadata.')
    return parsed.data
  })
  if (new Set(properties.map((property) => property.key)).size !== properties.length) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned duplicate property keys.')
  }
  return { properties, schemaHash: createHash('sha256').update(JSON.stringify(active)).digest('hex') }
}

export const createDeepCrmImportProvider = (input: {
  orgId: string; teamId: string; objectType: string; displayNameAttribute: string;
  emailAttribute?: string; phoneAttribute?: string;
  call: (tool: string, args: Record<string, unknown>) => Promise<McpToolResult>
}): CustomerImportProvider => ({
  async readFields(recordId) {
    const live = deepCrmImportProperties(payload(await input.call('crm_schema_get', { object_type: input.objectType })), input)
    const record = object(payload(await input.call('crm_record_get', { id: recordId })).record)
    if (record?.object_type !== input.objectType) throw new CustomerProviderError('UNAUTHORIZED', 'The CRM record is outside this customer object scope.')
    const redacted = Array.isArray(record?.redacted_attributes) ? new Set(record.redacted_attributes.filter((key): key is string => typeof key === 'string')) : new Set<string>()
    return projectCustomerFields(live.properties, object(record?.data) ?? {}, redacted)
  },
  async properties() {
    return deepCrmImportProperties(payload(await input.call('crm_schema_get', { object_type: input.objectType })), input)
  },
  async defineTextProperty({ key, label }) {
    const result = await input.call('crm_attribute_define', { object_type: input.objectType,
      slug: key, name: label, description: 'Text property explicitly created by a person importing Clients in Nessie.',
      type: 'text', config: { type: 'text', maxLength: 4000 },
    })
    const wire = result as McpToolResult & { resultType?: unknown }
    if (wire.resultType === 'input_required') return { state: 'input_required', code: 'CRM_INPUT_REQUIRED' }
    const code = string(object(result.structuredContent)?.code)
    if (result.isError && code === 'APPROVAL_REQUIRED') return { state: 'approval_required', code: 'CRM_APPROVAL_REQUIRED' }
    if (result.isError && code && denied.has(code)) return { state: 'denied', code: 'CRM_PROPERTY_DENIED' }
    const defined = payload(result)
    if (defined.slug !== key || defined.type !== 'text') {
      throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM did not confirm the requested text property.')
    }
    return { state: 'done' }
  },
  async createRecord({ values, idempotencyKey }) {
    let result: McpToolResult
    try {
      result = await input.call('crm_record_create', { object_type: input.objectType,
        data: values, reason: 'Created by a person through Nessie Clients spreadsheet import',
        idempotency_key: idempotencyKey,
      })
    } catch { throw new CustomerImportWriteError(false, 'WRITE_UNCERTAIN') }
    if (result.resultType === 'input_required') throw new CustomerImportWriteError(true, 'CRM_INPUT_REQUIRED', 'approval')
    if (result.isError) {
      const code = object(result.structuredContent)?.code
      const definite = typeof code === 'string' && definiteRefusals.has(code)
      throw new CustomerImportWriteError(definite,
        definite ? code === 'DUPLICATE_FOUND' ? 'CRM_DUPLICATE' : 'CRM_CREATE_REFUSED' : 'WRITE_UNCERTAIN',
        definite ? refusals[code] ?? null : null)
    }
    const recordId = string(object(payload(result).record)?.id)
    if (!recordId) throw new CustomerImportWriteError(false, 'WRITE_UNCERTAIN')
    return { provider: 'deepcrm', orgId: input.orgId, teamId: input.teamId, recordId }

  },
})
