import { z } from 'zod'
import { SmsProviderError, smsSid } from './sms-provider-request.js'
import type { SmsRegulation } from './sms-provider-regulatory.js'
import { smsDescribedHint, smsDescribedOptions, smsOptionalField, smsResolveField, type SmsApplicant } from './sms-applicant-fields.js'

const field = z.object({ machine_name: z.string().min(1), friendly_name: z.string().min(1), description: z.string() })
const entity = z.object({ fields: z.array(z.string()), detailed_fields: z.array(field) })
const accepted = entity.extend({ name: z.string(), type: z.string().min(1), url: z.string().url() })
const evidence = z.object({ name: z.string(), type: z.literal('document'), requirement_name: z.string().min(1),
  description: z.string(), accepted_documents: z.array(accepted).min(1) })
// Twilio also returns one empty group when an application requires business details alone.
const documentGroups = z.union([z.array(z.array(evidence).min(1)), z.tuple([z.tuple([])])])
const requirements = z.object({ end_user: z.array(entity), supporting_document: documentGroups })
export type SmsRequirement = {
  key: string; label: string; required: boolean; type: 'text' | 'email' | 'select' | 'document'; hint: string
  alternatives: string[]; options: { value: string; label: string }[]
  /** Answered by Nessie from the applicant, never shown or asked; `value` is that answer once it is known. */
  internal: boolean; value: string | null
  documentTypes: { value: string; label: string; fileRequirement: 'unknown'; fields: {
    key: string; label: string; hint: string; required: boolean; type: 'text' | 'address'
  }[] }[]
}

/** The end-user attributes sent to the provider: the person's answers plus Nessie's own for internal keys. */
export const smsApplicationFields = (regulation: SmsRegulation, values: Record<string, string>,
  applicant: SmsApplicant) => {
  const { metadata } = smsRegulatoryRequirements(regulation)
  const result: Record<string, string> = {}
  for (const item of metadata.end_user) for (const key of item.fields) {
    const description = item.detailed_fields.find((entry) => entry.machine_name === key)?.description ?? ''
    const resolved = smsResolveField(key, description, applicant)
    const value = resolved.internal ? resolved.value : values[key] ?? (smsOptionalField(key) ? '' : undefined)
    if (value !== null && value !== undefined) result[key] = value
  }
  return result
}

/**
 * Every supporting-document requirement is its own slot that must be satisfied, keyed by the provider's
 * `requirement_name` (which is how Twilio's evaluation names a missing one); only a requirement's
 * `accepted_documents` are alternatives. Merging requirements into one slot let the Czech regulation's
 * representative ID and authorisation go unasked.
 */
const smsDocumentRequirements = (metadata: z.infer<typeof requirements>) => {
  const slots = new Map<string, { key: string; name: string; description: string
    accepted: z.infer<typeof accepted>[] }>()
  for (const item of metadata.supporting_document.flat()) {
    const slot = slots.get(item.requirement_name) ?? { key: item.requirement_name, name: item.name,
      description: item.description, accepted: [] }
    for (const doc of item.accepted_documents) {
      if (!slot.accepted.some((entry) => entry.type === doc.type)) slot.accepted.push(doc)
    }
    slots.set(item.requirement_name, slot)
  }
  return [...slots.values()]
}

export const smsRegulatoryRequirements = (regulation: SmsRegulation, applicant?: SmsApplicant) => {
  const hasUnsupportedConstraints = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(hasUnsupportedConstraints)
    if (!value || typeof value !== 'object') return false
    return Object.entries(value).some(([key, entry]) =>
      (key === 'constraints' && entry !== null && entry !== undefined
        && (typeof entry !== 'object' || Object.keys(entry).length > 0)) || hasUnsupportedConstraints(entry))
  }
  if (hasUnsupportedConstraints(regulation.requirements)) throw new SmsProviderError(
    'REGULATORY_CONSTRAINTS_UNSUPPORTED')
  const parsed = requirements.safeParse(regulation.requirements)
  if (!parsed.success) throw new SmsProviderError('REGULATORY_METADATA_UNSUPPORTED')
  const value = parsed.data
  const result: SmsRequirement[] = []
  for (const item of value.end_user) {
    for (const key of item.fields) {
      const details = item.detailed_fields.find((entry) => entry.machine_name === key)
      if (!details) throw new SmsProviderError('REGULATORY_METADATA_UNSUPPORTED')
      if (result.some((entry) => entry.key === key)) continue
      const { internal, value } = smsResolveField(key, details.description, applicant)
      const options = internal ? [] : smsDescribedOptions(details.description)
      result.push({ key, label: details.friendly_name, required: !smsOptionalField(key),
        type: key === 'email' ? 'email' : options.length ? 'select' : 'text',
        hint: internal ? '' : smsDescribedHint(details.description), alternatives: [],
        options: options.map((option) => ({ value: option, label: option })), documentTypes: [],
        internal, value })
    }
  }
  for (const slot of smsDocumentRequirements(value)) {
    result.push({ key: slot.key, label: slot.name, required: true, internal: false, value: null,
      type: 'document', hint: slot.description,
      alternatives: slot.accepted.map((doc) => doc.type),
      options: slot.accepted.map((doc) => ({ value: doc.type, label: doc.name })),
      documentTypes: slot.accepted.map((doc) => ({
        value: doc.type, label: doc.name, fileRequirement: 'unknown' as const, fields: doc.fields.map((key) => {
          const details = doc.detailed_fields.find((entry) => entry.machine_name === key)
          if (!details) throw new SmsProviderError('REGULATORY_METADATA_UNSUPPORTED')
          return { key, label: key === 'address_sids' ? 'Business address' : details.friendly_name,
            hint: key === 'address_sids' ? '' : details.description, required: true,
            type: key === 'address_sids' ? 'address' as const : 'text' as const }
        }),
      })),
    })
  }
  return { requirements: result, metadata: value }
}
export const smsValidateApplicationEvidence = (regulation: SmsRegulation, fields: Record<string, string>,
  documents: { kind: string; attributes: unknown; status: string }[], applicant: SmsApplicant) => {
  const { metadata } = smsRegulatoryRequirements(regulation)
  const issues: { key: string; message: string }[] = []
  const normalized = smsApplicationFields(regulation, fields, applicant)
  for (const entity of metadata.end_user) for (const key of entity.fields) {
    if (!smsOptionalField(key) && !normalized[key]?.trim()
      && !issues.some((issue) => issue.key === key)) issues.push({ key, message: 'Required field missing' })
  }
  for (const slot of smsDocumentRequirements(metadata)) {
    const valid = slot.accepted.some((accepted) => documents.some((doc) => {
      if (doc.kind !== accepted.type || doc.status !== 'ready') return false
      const attrs = z.record(z.unknown()).safeParse(doc.attributes)
      if (!attrs.success) return false
      return accepted.fields.every((key) => key === 'address_sids'
        ? z.array(smsSid('AD')).min(1).safeParse(attrs.data[key]).success
        : typeof attrs.data[key] === 'string' && (attrs.data[key] as string).trim().length > 0)
    }))
    if (!valid) issues.push({ key: slot.key, message: 'Accepted evidence required' })
  }
  return issues
}
