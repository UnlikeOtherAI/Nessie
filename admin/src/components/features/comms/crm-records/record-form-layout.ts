import type { CrmField, CrmObject, CrmRecord } from '@nessie/schemas'

/**
 * How a record form is laid out: the fields a person fills in first, in the
 * order a form asks for them, and the rest behind "More fields". The CRM's
 * schema says what exists; this says what a first-time user meets. The
 * orders name the slugs DeepCRM's standard template, Nessie's profile model
 * and HubSpot give those fields; an unknown object shows its name, its
 * required fields and the first few others.
 */

const PERSON_FIRST = [
  'name', 'firstname', 'lastname', 'emails', 'email', 'phones', 'phone', 'mobilephone', 'company',
  'title', 'jobtitle', 'job_title', 'lifecycle_stage', 'lifecyclestage',
]
const BUSINESS_FIRST = [
  'name', 'website', 'domains', 'domain', 'industry', 'size', 'location', 'lifecycle_stage',
  'lifecyclestage', 'description',
]
const LOCATION_FIRST = [
  'name', 'kind', 'address', 'phones', 'emails', 'website', 'nessie_owned_by', 'description',
]
const AFFILIATION_FIRST = [
  'name', 'person', 'business', 'location', 'role', 'title', 'start_date', 'end_date',
]
/** Written by the CRM itself: a form never asks for them. */
const SYSTEM_KEYS = new Set([
  'last_activity_at', 'created_at', 'updated_at', 'createdate', 'lastmodifieddate', 'hs_object_id',
])
/** How many fields an unknown object shows before the fold. */
const OTHER_FIRST_COUNT = 6

export type RecordFormShape = 'person' | 'business' | 'location' | 'affiliation' | 'other'

export const recordFormShape = (schema: Pick<CrmObject, 'kind' | 'objectType'>): RecordFormShape =>
  schema.kind === 'contacts' || ['person', 'people', 'contact', 'contacts'].includes(schema.objectType)
    ? 'person'
    : schema.kind === 'businesses' || ['company', 'companies', 'business', 'businesses'].includes(schema.objectType)
      ? 'business'
      : schema.objectType === 'nessie_location' || schema.objectType === 'location'
        ? 'location'
        : schema.objectType === 'nessie_affiliation' || schema.objectType === 'affiliation'
          ? 'affiliation' : 'other'

const FIRST: Record<RecordFormShape, readonly string[]> = {
  affiliation: AFFILIATION_FIRST, business: BUSINESS_FIRST, location: LOCATION_FIRST,
  other: [], person: PERSON_FIRST,
}

export type RecordFormGroup = { fields: CrmField[]; key: string; label: string | null }
export type RecordFormLayout = { more: RecordFormGroup[]; primary: CrmField[] }

export const fieldRequired = (field: CrmField): boolean =>
  (field.required || field.profileRequired === true) && !field.hasDefault

export const recordFormLayout = (
  schema: CrmObject,
  record?: CrmRecord,
  initialValues?: Record<string, unknown>,
): RecordFormLayout => {
  const editing = Boolean(record)
  const shape = recordFormShape(schema)
  const valued = (field: CrmField): boolean =>
    record?.values[field.key] != null || initialValues?.[field.key] != null
  const shown = schema.fields.filter((field) => {
    if (SYSTEM_KEYS.has(field.key) || field.type === 'unsupported') return false
    // An affiliation is the selected person, workplace, role and dates. Its
    // provider-required primary label is generated on create, not edited here.
    if (shape === 'affiliation' && field.key === schema.nameField) return false
    // A field the CRM owns is read, never asked for: it is shown only where
    // there is something to read.
    if (field.readOnly) return editing && valued(field)
    return true
  })
  const order = FIRST[shape]
  const rank = (field: CrmField): number => {
    if (field.key === schema.nameField) return 0
    const known = order.indexOf(field.key)
    if (known !== -1) return known + 1
    return 1000 + schema.fields.indexOf(field)
  }
  const first = (field: CrmField): boolean =>
    field.key === schema.nameField || order.includes(field.key) || fieldRequired(field) || valued(field)
  const primary = shown.filter(first).sort((left, right) => rank(left) - rank(right))
  if (order.length === 0) {
    for (const field of shown) {
      if (primary.length >= OTHER_FIRST_COUNT) break
      if (!primary.includes(field)) primary.push(field)
    }
  }
  const groups = new Map<string, RecordFormGroup>()
  for (const field of shown) {
    if (primary.includes(field)) continue
    const key = field.group ?? ''
    const group = groups.get(key) ?? { fields: [], key, label: field.groupLabel ?? null }
    group.fields.push(field)
    groups.set(key, group)
  }
  return { more: [...groups.values()], primary }
}

/** The field types that take their value in a plain text control. */
export const TEXT_LIKE_TYPES = new Set(['text', 'email', 'phone', 'url', 'number'])

/** The field types whose control is wide enough to want the form's full width. */
export const WIDE_TYPES = new Set([
  'currency', 'hours', 'json', 'location', 'personal_name', 'reference', 'textarea',
])

/**
 * A few of the standard template's labels say less than they could ("Domains",
 * "Kind"); where the CRM still carries the template's own label, the form
 * reads a plainer one. A label somebody changed in the CRM is kept.
 */
const TEMPLATE_LABELS: Record<string, string> = {
  domains: 'Domains', emails: 'Emails', kind: 'Kind', phones: 'Phones', registry_id: 'Registry identifier',
  size: 'Size', tax_id: 'Tax identifier', websites: 'Websites',
}

export const usesTemplateLabel = (field: Pick<CrmField, 'key' | 'label'>): boolean =>
  TEMPLATE_LABELS[field.key]?.toLocaleLowerCase() === field.label.trim().toLocaleLowerCase()

/** Fields whose key alone says what help a first-time user needs. */
export const FIELD_HELP_KEYS = new Set([
  'domains', 'lifecycle_stage', 'nessie_owned_by', 'nessie_operated_by', 'nessie_physical_parent', 'source',
])

export const FIELD_PLACEHOLDERS: Record<string, string> = {
  domains: 'example.com', email: 'name@example.com', emails: 'name@example.com',
  linkedin: 'https://www.linkedin.com/in/…', website: 'https://', websites: 'https://',
}
