import type { McpToolResult } from '@nessie/mcp-client'
import {
  NEWSLETTER_CONSENT_DEEPCRM_ATTRIBUTES as CONSENT,
  newsletterConsentFrom,
  type CommsCustomerKey as CustomerRecordKey,
  type CommsCustomerProviderPage as CustomerPage,
  type CommsCustomerSummary as CustomerSummary,
  type CommsLifecycleSummary as LifecycleSummary,
} from '@nessie/schemas'

import {
  CustomerProviderError,
  FIND_BY_IDENTITY_LIMIT,
  MAX_LIFECYCLE_STAGES,
  type CustomerProvider,
  type CustomerRecord,
  type CustomerRecordSource,
} from './comms-customer-provider.js'
import { normaliseCrmEmails, normaliseCrmPhones } from './comms-crm-normalise.js'

import { createDeepCrmImportProvider } from './comms-deepcrm-import.js'
import { deepCrmObject as object, deepCrmString as string,
  deepCrmToolErrorCode as toolErrorCode, deepCrmToolPayload as toolPayload, type DeepCrmObject as JsonObject,
} from './comms-deepcrm-data.js'

/**
 * The lifecycle attribute of DeepCRM's standard CRM template: a tenant-editable
 * select on the person and company object types. An object type without it
 * cannot be counted by stage, and the dashboard says so instead of guessing.
 */
const LIFECYCLE_ATTRIBUTE = 'lifecycle_stage'

/** The live options of the object type's lifecycle select, in schema order. */
const lifecycleOptions = (schema: JsonObject): Array<{ id: string; label: string }> => {
  if (!Array.isArray(schema.attributes)) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid object schema.')
  }
  const attribute = schema.attributes.map(object).find((candidate) =>
    candidate?.slug === LIFECYCLE_ATTRIBUTE
    && (candidate.type === 'select' || candidate.type === 'status')
    && !candidate.archived_at)
  const options = object(attribute?.config)?.options
  if (!attribute || !Array.isArray(options)) {
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM has no lifecycle stage to count by.')
  }
  const live = options.map((raw) => {
    const option = object(raw)
    const id = string(option?.id)
    const label = string(option?.label)
    if (!id || !label) {
      throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid lifecycle stage.')
    }
    return { id, label, archived: option?.archived === true }
  }).filter((option) => !option.archived)
  if (live.length > MAX_LIFECYCLE_STAGES) {
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM lists more lifecycle stages than can be counted.')
  }
  return live.map(({ id, label }) => ({ id, label }))
}

type ContactAttributes = { emailAttribute?: string | undefined; phoneAttribute?: string | undefined }

const PHONE_ATTRIBUTE_FALLBACKS = ['phones', 'phone', 'phone_numbers', 'mobilephone'] as const

/**
 * The strings an attribute holds, whatever its shape: a scalar, a list, or
 * DeepCRM's `{ value }` / `{ email }` / `{ phone_number }` / `{ number }` element objects.
 */
const attributeStrings = (value: unknown): string[] => {
  const values = Array.isArray(value) ? value : [value]
  return values.flatMap((entry) => {
    if (typeof entry === 'string') return [entry]
    const element = object(entry)
    const text = string(element?.value) ?? string(element?.email) ?? string(element?.phone_number)
      ?? string(element?.phone) ?? string(element?.e164) ?? string(element?.number)
      ?? string(element?.original_phone_number)
    return text ? [text] : []
  })
}

const redactedAttributes = (record: JsonObject | null): ReadonlySet<string> =>
  new Set(Array.isArray(record?.redacted_attributes)
    ? record.redacted_attributes.filter((item): item is string => typeof item === 'string')
    : [])

const extractPhones = (data: JsonObject | null, redacted: ReadonlySet<string>, mapped?: string): string[] => {
  if (!data) return []
  if (mapped) {
    if (redacted.has(mapped)) return []
    const values = normaliseCrmPhones(attributeStrings(data[mapped]))
    if (values.length > 0) return values
  }
  for (const slug of PHONE_ATTRIBUTE_FALLBACKS) {
    if (slug === mapped || redacted.has(slug)) continue
    const values = normaliseCrmPhones(attributeStrings(data[slug]))
    if (values.length > 0) return values
  }
  return []
}

const recordSummary = (
  value: unknown,
  key: Omit<CustomerRecordKey, 'recordId'>,
  fetchedAt: string,
  attributes: ContactAttributes,
): CustomerSummary => {
  const record = object(value)
  const id = string(record?.id)
  const displayName = string(record?.display_name)
  if (!id || !displayName) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid customer record.')
  }
  const data = object(record?.data)
  const redacted = redactedAttributes(record)
  return {
    key: { ...key, recordId: id },
    displayName,
    ...(string(data?.company_name) ? { companyLabel: string(data?.company_name) } : {}),
    ...(string(data?.lifecycle) ? { lifecycle: string(data?.lifecycle) } : {}),
    ...(typeof record?.version === 'number' ? { sourceVersion: String(record.version) } : {}),
    fetchedAt,
    emails: attributes.emailAttribute && !redacted.has(attributes.emailAttribute)
      ? normaliseCrmEmails(attributeStrings(data?.[attributes.emailAttribute])) : [],
    phones: extractPhones(data, redacted, attributes.phoneAttribute),
  }
}

/** An active attribute's type, multiplicity and, for a choice, its live option ids. */
type AttributeShape = { type: string; isMulti: boolean; options: string[] }

const liveOptionIds = (attribute: JsonObject): string[] => {
  const options = object(attribute.config)?.options
  return Array.isArray(options) ? options.flatMap((raw) => {
    const option = object(raw)
    const id = string(option?.id)
    return id && option?.archived !== true ? [id] : []
  }) : []
}

/**
 * The live shape of each active attribute on the customer object, read from
 * DeepCRM's own schema on every create: the team's mapping names attributes,
 * and only DeepCRM knows what each one holds. Its standard template's
 * `person.name` is a `personal_name` object and `person.emails` a list, so a
 * bare string for either is refused.
 */
const attributeShapes = async (
  call: (tool: string, args: JsonObject) => Promise<McpToolResult>,
  objectType: string,
): Promise<Map<string, AttributeShape>> => {
  const payload = toolPayload(await call('crm_schema_get', { object_type: objectType }))
  if (!Array.isArray(payload.attributes)) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid customer object schema.')
  }
  const shapes = new Map<string, AttributeShape>()
  for (const value of payload.attributes) {
    const attribute = object(value)
    const slug = string(attribute?.slug)
    const type = string(attribute?.type)
    if (!attribute || !slug || !type || attribute.archived_at) continue
    shapes.set(slug, { type, isMulti: attribute.is_multi === true, options: liveOptionIds(attribute) })
  }
  return shapes
}

/** One string written in the shape its attribute stores. */
const attributeValue = (shapes: Map<string, AttributeShape>, slug: string, value: string): unknown => {
  const shape = shapes.get(slug)
  if (!shape) {
    throw new CustomerProviderError(
      'UPSTREAM_ERROR', `DeepCRM has no active "${slug}" attribute on the selected customer object.`,
    )
  }
  const single = shape.type === 'personal_name' ? { full: value } : value
  return shape.isMulti ? [single] : single
}

/** How DeepCRM's `standard_crm` person says how a person reached the team. */
const SOURCE_ATTRIBUTE = 'source'

/**
 * `source: <choice>` when the live object holds a choice attribute named
 * `source` with that option active; nothing otherwise. A tenant that renamed,
 * archived or never had it gets a person without one rather than a refusal.
 */
const sourceData = (shapes: Map<string, AttributeShape>, choice: CustomerRecordSource | undefined): JsonObject => {
  const shape = shapes.get(SOURCE_ATTRIBUTE)
  if (!choice || !shape || (shape.type !== 'select' && shape.type !== 'status')
    || !shape.options.includes(choice)) return {}
  return { [SOURCE_ATTRIBUTE]: attributeValue(shapes, SOURCE_ATTRIBUTE, choice) }
}

/**
 * The caller supplies a transport bound to the current principal. DeepCRM
 * applies its own live record visibility and redaction to every tool result.
 * No customer attributes are persisted by this adapter.
 */
export const createDeepCrmCustomerProvider = (input: {
  orgId: string
  teamId: string
  objectType: string
  displayNameAttribute: string
  emailAttribute?: string
  /** The attribute holding a person's phone; unset, phone lookups find nothing. */
  phoneAttribute?: string
  call: (tool: string, args: JsonObject) => Promise<McpToolResult>
  now?: () => Date
}): CustomerProvider => {
  const key = { provider: 'deepcrm' as const, orgId: input.orgId, teamId: input.teamId }
  const fetchedAt = (): string => (input.now ?? (() => new Date()))().toISOString()
  const attributes: ContactAttributes = {
    emailAttribute: input.emailAttribute, phoneAttribute: input.phoneAttribute,
  }
  const summaries = (records: unknown): CustomerSummary[] => {
    if (!Array.isArray(records)) {
      throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid record page.')
    }
    const at = fetchedAt()
    return records.map((record) => recordSummary(record, key, at, attributes))
  }
  const readStages = async () => ({ stages: lifecycleOptions(toolPayload(await input.call('crm_schema_get', {
    object_type: input.objectType,
  }))).map((option) => ({ key: option.id, label: option.label })) })
  return {
    import: createDeepCrmImportProvider(input),
    lifecycleStages: readStages,
    async prepare(): Promise<void> {
      await prepareDeepCrmCustomerScope({
        objectType: input.objectType,
        displayNameAttribute: input.displayNameAttribute,
        ...(input.emailAttribute ? { emailAttribute: input.emailAttribute } : {}),
        call: input.call,
      })
    },
    async list({ query, cursor, limit }): Promise<CustomerPage> {
      if (query?.trim()) {
        const payload = toolPayload(await input.call('crm_search', {
          query: query.trim(), object_types: [input.objectType], mode: 'keyword', limit,
        }))
        if (!Array.isArray(payload.hits)) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid search result.')
        }
        const at = fetchedAt()
        return {
          records: payload.hits.map((hit) => recordSummary(object(hit)?.record, key, at, attributes)),
          nextCursor: null,
        }
      }
      const payload = toolPayload(await input.call('crm_records_query', {
        object_type: input.objectType, cursor, limit,
      }))
      return {
        records: summaries(payload.records),
        nextCursor: typeof payload.next_cursor === 'string' ? payload.next_cursor : null,
      }
    },
    async get(recordId): Promise<CustomerRecord | null> {
      const result = await input.call('crm_record_get', { id: recordId })
      // A record merged into one the caller cannot see answers MERGED with no
      // survivor to show: to this caller it is restricted. A visible survivor
      // comes back as the record itself, with `redirected_from`.
      if (toolErrorCode(result) === 'MERGED') return null
      try {
        const payload = toolPayload(result)
        // Consent is three attributes of the record, which is what `crm_consent_get` reads too.
        const data = object(object(payload.record)?.data)
        return {
          ...recordSummary(payload.record, key, fetchedAt(), attributes),
          marketingConsent: newsletterConsentFrom({
            at: data?.[CONSENT.at], source: data?.[CONSENT.source], state: data?.[CONSENT.state],
          }),
        }
      } catch (error) {
        if (error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED') return null
        throw error
      }
    },
    async findByIdentity({ email, phone }): Promise<CustomerSummary[]> {
      const attribute = email ? input.emailAttribute : phone ? input.phoneAttribute : undefined
      const value = email ?? phone
      // A mapping the team never set is not an error: there is nothing to match.
      if (!attribute || !value) return []
      // DeepCRM compares an entire multi-value attribute for `eq`. A single
      // email or phone must instead use `contains`, which matches one item.
      const shape = (await attributeShapes(input.call, input.objectType)).get(attribute)
      if (!shape) {
        throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM no longer has the mapped identity attribute.')
      }
      const payload = toolPayload(await input.call('crm_records_query', {
        object_type: input.objectType,
        filter: { attribute, op: shape.isMulti ? 'contains' : 'eq', value },
        limit: FIND_BY_IDENTITY_LIMIT,
      }))
      const results = summaries(payload.records)
      const verified = results.filter((record) =>
        email ? record.emails.includes(email) : record.phones.includes(value))
      if (email && results.length > 0 && verified.length === 0) {
        throw new CustomerProviderError('UNAVAILABLE', 'CRM email search result could not be verified.')
      }
      return verified
    },
    async listByLifecycle({ stage, cursor, limit }) {
      const payload = toolPayload(await input.call('crm_records_query', {
        object_type: input.objectType,
        filter: { attribute: LIFECYCLE_ATTRIBUTE, op: 'eq', value: stage },
        ...(cursor ? { cursor } : {}),
        limit,
      }))
      return {
        records: summaries(payload.records),
        nextCursor: typeof payload.next_cursor === 'string' ? payload.next_cursor : null,
        total: null,
      }
    },
    async mergeRecords({ survivorId, mergedId, reason }) {
      const result = await input.call('crm_merge_records', {
        survivor_id: survivorId, merged_ids: [mergedId], reason,
      })
      const code = toolErrorCode(result)
      // DeepCRM's approval wrapper either raises APPROVAL_REQUIRED or answers
      // with an input request instead of a result; both wait for a person.
      if (code === 'APPROVAL_REQUIRED') {
        return { state: 'approval_required', error: 'DeepCRM needs an approval before it merges these records.' }
      }
      if (code === 'POLICY_DENIED') {
        return { state: 'denied', error: 'DeepCRM policy does not allow you to merge these records.' }
      }
      const payload = toolPayload(result)
      const ref = string(payload.merge_change_id)
      if (!ref) {
        return { state: 'approval_required', error: 'DeepCRM needs an approval before it merges these records.' }
      }
      return { state: 'done', ref }
    },
    async unmergeRecords({ ref, reason }) {
      const payload = toolPayload(await input.call('crm_unmerge', { merge_change_id: ref, reason }))
      const conflicts = Array.isArray(payload.conflicts) ? payload.conflicts.map(object) : []
      if (conflicts.length === 0) return { state: 'restored' }
      return {
        state: 'conflicts',
        conflicts: conflicts.map((conflict) => ({
          kind: string(conflict?.kind) ?? 'unknown',
          ...(string(conflict?.attribute) ? { attribute: string(conflict?.attribute) } : {}),
        })),
      }
    },
    async setConsent({ at, email, reason, state }) {
      // DeepCRM writes the attributes and, for `declined`, its own suppression in one transaction.
      const result = await input.call('crm_consent_set', {
        at, email, object_type: input.objectType, source: 'manual', state, ...(reason ? { reason } : {}),
      })
      const code = toolErrorCode(result)
      if (code === 'POLICY_DENIED' || code === 'APPROVAL_REQUIRED') {
        throw new CustomerProviderError('UNAUTHORIZED', 'DeepCRM does not let you change this person’s consent.')
      }
      toolPayload(result)
    },
    async lifecycleSummary(): Promise<LifecycleSummary> {
      const options = (await readStages()).stages
      const stages: LifecycleSummary['stages'] = []
      // crm_records_count applies the caller's own record visibility, so each
      // count is what this person may see, never the team's raw total.
      for (const option of options) {
        const payload = toolPayload(await input.call('crm_records_count', {
          object_type: input.objectType,
          filter: { attribute: LIFECYCLE_ATTRIBUTE, op: 'eq', value: option.key },
        }))
        const counted = payload.count
        if (typeof counted !== 'number' || !Number.isSafeInteger(counted) || counted < 0) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid stage count.')
        }
        stages.push({ key: option.key, label: option.label, count: counted })
      }
      return { stages, total: stages.reduce((sum, stage) => sum + stage.count, 0) }
    },
    async create({ displayName, email, source, reason, idempotencyKey }): Promise<CustomerSummary> {
      const shapes = await attributeShapes(input.call, input.objectType)
      const payload = toolPayload(await input.call('crm_record_create', {
        object_type: input.objectType,
        data: {
          [input.displayNameAttribute]: attributeValue(shapes, input.displayNameAttribute, displayName),
          ...(email && input.emailAttribute
            ? { [input.emailAttribute]: attributeValue(shapes, input.emailAttribute, email) } : {}),
          ...sourceData(shapes, source),
        },
        reason: reason ?? 'Created from Nessie Clients customer screen',
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      }))
      return recordSummary(payload.record, key, fetchedAt(), attributes)
    },
    async logActivity(activity): Promise<void> {
      toolPayload(await input.call('crm_activity_log', {
        kind: activity.kind,
        direction: activity.direction,
        occurred_at: activity.occurredAt,
        subject: activity.subject,
        about: [activity.recordId],
        external_ref: activity.externalRef,
        reason: activity.reason,
        idempotency_key: activity.idempotencyKey,
      }))
    },
    async addNote(note): Promise<void> {
      toolPayload(await input.call('crm_note_add', {
        title: note.title,
        body: note.body,
        about: [note.recordId],
        reason: note.reason,
        idempotency_key: note.idempotencyKey,
      }))
    },
  }
}

/**
 * The object types DeepCRM's `standard_crm` template defines. A fresh team's
 * tenant holds only DeepCRM's `system` template, so choosing one of these as
 * the customer object applies the template on save — the idempotent
 * `crm_template_apply` leaves every existing slug untouched.
 */
const STANDARD_CRM_TEMPLATE = 'standard_crm'
const STANDARD_CRM_OBJECT_TYPES = new Set(['person', 'company', 'deal'])

export type DeepCrmMappingField = 'objectType' | 'displayNameAttribute' | 'emailAttribute'

/** The saved mapping names something the team's DeepCRM does not hold. */
export class DeepCrmMappingError extends Error {
  override readonly name = 'DeepCrmMappingError'

  constructor(public readonly fields: DeepCrmMappingField[], message: string) {
    super(message)
  }
}

const errorCode = (result: McpToolResult): string | undefined =>
  result.isError ? string(object(result.structuredContent)?.code) : undefined

/**
 * Make the team's DeepCRM ready for Clients the moment an admin chooses it,
 * acting as that admin. The first call provisions the team's DeepCRM tenant
 * (DeepCRM flow F10); a missing standard customer object is created from the
 * standard CRM template; and the mapping is checked against the live schema, so
 * a save that succeeds is a CRM the team's readers can browse.
 */
export const prepareDeepCrmCustomerScope = async (input: {
  objectType: string
  displayNameAttribute: string
  emailAttribute?: string
  call: (tool: string, args: JsonObject) => Promise<McpToolResult>
}): Promise<{ templateApplied: boolean }> => {
  const readSchema = () => input.call('crm_schema_get', { object_type: input.objectType })
  let schema = await readSchema()
  let templateApplied = false
  if (errorCode(schema) === 'UNKNOWN_OBJECT_TYPE') {
    if (!STANDARD_CRM_OBJECT_TYPES.has(input.objectType)) {
      throw new DeepCrmMappingError(['objectType'], `DeepCRM has no "${input.objectType}" object type.`)
    }
    const applied = await input.call('crm_template_apply', { template: STANDARD_CRM_TEMPLATE })
    const refusal = errorCode(applied)
    if (refusal === 'POLICY_DENIED' || refusal === 'APPROVAL_REQUIRED') {
      throw new CustomerProviderError(
        'UNAUTHORIZED', 'Creating the standard CRM objects needs a DeepCRM team owner or admin.',
      )
    }
    toolPayload(applied)
    templateApplied = true
    schema = await readSchema()
  }
  const shapes = new Map<string, AttributeShape>()
  const payload = toolPayload(schema)
  if (!Array.isArray(payload.attributes)) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid customer object schema.')
  }
  for (const value of payload.attributes) {
    const attribute = object(value)
    const slug = string(attribute?.slug)
    const type = string(attribute?.type)
    if (attribute && slug && type && !attribute.archived_at) {
      shapes.set(slug, { type, isMulti: attribute.is_multi === true, options: liveOptionIds(attribute) })
    }
  }
  const missing: DeepCrmMappingField[] = []
  if (!shapes.has(input.displayNameAttribute)) missing.push('displayNameAttribute')
  if (input.emailAttribute && !shapes.has(input.emailAttribute)) missing.push('emailAttribute')
  if (missing.length) {
    throw new DeepCrmMappingError(missing, `DeepCRM's "${input.objectType}" object has no such active attribute.`)
  }
  return { templateApplied }
}
