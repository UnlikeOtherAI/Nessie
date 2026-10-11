import { z } from 'zod'
import { SmsProviderError, smsSid } from './sms-provider-request.js'
import type { SmsRegulation } from './sms-provider-regulatory.js'
import { smsDerivedValue, smsDescribedOptions, smsInternalField, smsOptionalField,
  type SmsApplicant } from './sms-applicant-fields.js'

const field = z.object({ machine_name: z.string().min(1), friendly_name: z.string().min(1), description: z.string() })
const entity = z.object({ fields: z.array(z.string()), detailed_fields: z.array(field) })
const accepted = entity.extend({ name: z.string(), type: z.string().min(1), url: z.string().url() })
const evidence = z.object({ name: z.string(), type: z.literal('document'), requirement_name: z.string().min(1),
  description: z.string(), accepted_documents: z.array(accepted).min(1) })
const requirements = z.object({ end_user: z.array(entity), supporting_document: z.array(z.array(evidence).min(1)) })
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
  const declared = [...new Set(metadata.end_user.flatMap((item) => item.fields))]
  const decided = declared.flatMap((key) => {
    if (smsInternalField(key)) {
      const value = smsDerivedValue(key, applicant)
      return value === null ? [] : [[key, value] as const]
    }
    return smsOptionalField(key) && values[key] === undefined ? [[key, ''] as const] : []
  })
  const answered = Object.entries(values).filter(([key]) => declared.includes(key) && !smsInternalField(key))
  return { ...Object.fromEntries(answered), ...Object.fromEntries(decided) }
}

/** Provider alternatives remain grouped; flattening them would falsely require every alternative. */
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
      const internal = smsInternalField(key)
      const options = internal ? [] : smsDescribedOptions(details.description)
      result.push({ key, label: details.friendly_name, required: !smsOptionalField(key),
        type: key === 'email' ? 'email' : options.length ? 'select' : 'text',
        hint: internal ? '' : details.description, alternatives: [],
        options: options.map((option) => ({ value: option, label: option })), documentTypes: [],
        internal, value: internal && applicant ? smsDerivedValue(key, applicant) : null })
    }
  }
  for (const [index, group] of value.supporting_document.entries()) {
    const types = [...new Map(group.flatMap((item) => item.accepted_documents)
      .map((doc) => [doc.type, doc.name])).values()]
    result.push({ key: `evidence_${index}`, label: types.length === 1 ? types[0] ?? '' : 'Business document',
      required: true, internal: false, value: null,
      type: 'document', hint: [...new Set(group.map((item) => item.description).filter(Boolean))].join('\n'),
      alternatives: [...new Set(group.flatMap((item) => item.accepted_documents.map((doc) => doc.type)))],
      options: group.flatMap((item) => item.accepted_documents.map((doc) => ({ value: doc.type, label: doc.name }))),
      documentTypes: group.flatMap((item) => item.accepted_documents.map((doc) => ({
        value: doc.type, label: doc.name, fileRequirement: 'unknown' as const, fields: doc.fields.map((key) => {
          const details = doc.detailed_fields.find((entry) => entry.machine_name === key)
          if (!details) throw new SmsProviderError('REGULATORY_METADATA_UNSUPPORTED')
          return { key, label: key === 'address_sids' ? 'Business address' : details.friendly_name,
            hint: key === 'address_sids' ? '' : details.description, required: true,
            type: key === 'address_sids' ? 'address' as const : 'text' as const }
        }),
      }))),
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
  for (const [index, group] of metadata.supporting_document.entries()) {
    const valid = group.some((item) => item.accepted_documents.some((accepted) => documents.some((doc) => {
      if (doc.kind !== accepted.type || doc.status !== 'ready') return false
      const attrs = z.record(z.unknown()).safeParse(doc.attributes)
      if (!attrs.success) return false
      return accepted.fields.every((key) => key === 'address_sids'
        ? z.array(smsSid('AD')).min(1).safeParse(attrs.data[key]).success
        : typeof attrs.data[key] === 'string' && (attrs.data[key] as string).trim().length > 0)
    })))
    if (!valid) issues.push({ key: `evidence_${index}`, message: 'Accepted evidence required' })
  }
  return issues
}
