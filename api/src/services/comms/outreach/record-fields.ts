import type { CommsCrmAuthority } from '@prisma/client'
import {
  isOutreachCrmField, outreachFirstName, type AuthorizedActionContext, type CommsCustomerSummary,
  type CrmField, type OutreachMergeField,
} from '@nessie/schemas'
import { CustomerProviderError } from '@nessie/team-admin'
import { contactViewer } from '../contacts/record-reader.js'
import type { ContactServiceDeps } from '../contacts/deps.js'
import { CrmRecordError } from '../crm-records/provider.js'
import { resolveCrmRecordProvider } from '../crm-records/resolution.js'

/** Existing template sources named summary facts before native fields were supported. */
const SUMMARY_FACTS: Record<string, (record: CommsCustomerSummary) => string | undefined> = {
  company: (record) => record.companyLabel,
  display_name: (record) => record.displayName,
  email: (record) => record.emails[0],
  lifecycle: (record) => record.lifecycle,
  name: (record) => record.displayName,
  owner: (record) => record.ownerLabel,
  phone: (record) => record.phones[0],
}

/** Only typed text-like values; never stringify arbitrary JSON or linked records into a message. */
export const outreachNativeFieldValue = (field: CrmField, value: unknown): string | undefined => {
  if (!isOutreachCrmField(field)) return undefined
  const scalar = (item: unknown): string | undefined => {
    if (field.type === 'personal_name') {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined
      const name = item as Record<string, unknown>
      return typeof name.full === 'string' ? name.full
        : [name.first, name.last].filter((part): part is string => typeof part === 'string').join(' ')
    }
    if (field.type === 'number' ? typeof item !== 'number' || !Number.isFinite(item)
      : field.type === 'boolean' ? typeof item !== 'boolean' : typeof item !== 'string') return undefined
    const text = String(item)
    return field.type === 'select' ? field.options.find((option) => option.value === text)?.label ?? text : text
  }
  const values = field.multiple ? (Array.isArray(value) ? value : []) : [value]
  const parts = values.map(scalar)
  if (parts.some((part) => part === undefined)) return undefined
  const text = parts.join(', ').trim()
  return text && text.length <= 500 ? text : undefined
}

/** One request-local native reader, under the current human and exact visible authority. */
export const createOutreachRecordFields = (
  deps: Pick<ContactServiceDeps, 'resolveRecordProvider' | 'secretResolver' | 'deepCrm'>,
  actor: AuthorizedActionContext, authority: CommsCrmAuthority,
) => {
  const load = async () => {
    const provider = await (deps.resolveRecordProvider ?? resolveCrmRecordProvider)({
      kind: 'contacts', authority, viewer: contactViewer(actor),
      secretResolver: deps.secretResolver, deepCrm: deps.deepCrm,
    })
    return { provider, schema: await provider.schema() }
  }
  let pending: ReturnType<typeof load> | undefined
  return async (recordId: string, summary: CommsCustomerSummary, fields: readonly OutreachMergeField[]):
  Promise<Record<string, string> | null> => {
    const values: Record<string, string> = {}
    const native = fields.filter((field) => field.source.startsWith('crm:'))
    for (const field of fields) {
      if (field.source === 'contact:first_name') values[field.key] = outreachFirstName(summary.displayName)
      if (field.source === 'contact:name') values[field.key] = summary.displayName
    }
    if (native.length === 0) return values
    try {
      const { provider, schema } = await (pending ??= load())
      const record = await provider.get(recordId)
      if (record.id !== recordId) return null
      for (const field of native) {
        const key = field.source.slice(4)
        if (record.redactedKeys.includes(key)) continue
        const definition = schema.fields.find((item) => item.key === key)
        const fact = Object.hasOwn(SUMMARY_FACTS, key) ? SUMMARY_FACTS[key] : undefined
        // Preserve previously supported summary aliases; native values and redaction take precedence.
        const value = definition && isOutreachCrmField(definition)
          ? outreachNativeFieldValue(definition, record.values[key]) : fact?.(summary)
        if (value?.trim() && value.length <= 500) values[field.key] = value.trim()
      }
      return values
    } catch (error) {
      if (error instanceof CrmRecordError) {
        if (error.status === 403 || error.status === 404) return null
        throw new CustomerProviderError('UNAVAILABLE', 'The CRM could not be read')
      }
      if (error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED') return null
      throw error
    }
  }
}
