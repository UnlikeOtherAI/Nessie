import type { ClientProfileRole, ClientRelationRole } from '@nessie/schemas'
import { deepCrmArgumentsSha256 } from '@nessie/runtime'

export type ProfileFieldSpec = {
  key: string; label: string; type: string; required?: boolean; multiple?: boolean;
  options?: string[]; targets?: ClientProfileRole[]; relation?: ClientRelationRole;
}
export type ProfileObjectSpec = {
  role: ClientProfileRole; key: string; singular: string; plural: string; description: string;
  fields: ProfileFieldSpec[]
}
const text = (key: string, label: string, required = false): ProfileFieldSpec => ({ key, label, type: 'text', required })
const reference = (key: string, label: string, targets: ClientProfileRole[], relation: ClientRelationRole,
  required = false, multiple = false): ProfileFieldSpec => ({ key, label, type: 'reference', targets,
    relation, required, multiple })
const entityRoles: ClientProfileRole[] = ['person', 'business', 'location']

/** Versioned additive intent. Live CRM definitions, not these recipes, remain the runtime schema. */
export const CLIENT_PROFILE_MODEL_VERSION = 1
export const CLIENT_PROFILE_OBJECTS: ProfileObjectSpec[] = [
  { role: 'person', key: 'person', singular: 'Person', plural: 'People',
    description: 'Customer people and their communication details.', fields: [
      text('job_title', 'Job title'), text('notes', 'Notes'), { key: 'websites', label: 'Websites', type: 'url', multiple: true },
    ] },
  { role: 'business', key: 'company', singular: 'Business', plural: 'Businesses',
    description: 'Customer businesses, legal identities and business structures.', fields: [
      text('legal_name', 'Legal name'), text('trading_name', 'Trading name'), text('registry_id', 'Registry identifier'),
      text('tax_id', 'Tax identifier'), text('jurisdiction', 'Jurisdiction'), text('sector', 'Sector'),
      text('description', 'Description'), { key: 'website', label: 'Website', type: 'url' },
      { key: 'registered_address', label: 'Registered address', type: 'location' },
      reference('nessie_legal_parent', 'Legal parent', ['business'], 'legal_parent'),
      reference('current_turnover', 'Selected turnover observation', ['financial_observation'],
        'current_turnover'),
    ] },
  { role: 'location', key: 'nessie_location', singular: 'Location', plural: 'Locations',
    description: 'A venue, office, shop, warehouse or another customer place.', fields: [
      text('name', 'Name', true), { key: 'kind', label: 'Kind', type: 'select',
        options: ['venue', 'office', 'shop', 'warehouse', 'other'] },
      { key: 'address', label: 'Address', type: 'location' },
      { key: 'emails', label: 'Email addresses', type: 'email', multiple: true },
      { key: 'phones', label: 'Phone numbers', type: 'phone', multiple: true },
      { key: 'website', label: 'Website', type: 'url' }, text('description', 'Description'),
      { key: 'opening_hours', label: 'Opening hours', type: 'hours' },
      reference('nessie_physical_parent', 'Parent location', ['location'], 'physical_parent'),
      reference('nessie_owned_by', 'Owned by', ['business'], 'owned_by', false, true),
      reference('nessie_operated_by', 'Operated by', ['business'], 'operated_by', false, true),
    ] },
  { role: 'affiliation', key: 'nessie_affiliation', singular: 'Affiliation', plural: 'Affiliations',
    description: 'One role or period connecting a person to a business or location; concurrent periods are allowed.',
    fields: [text('name', 'Name', true),
      reference('person', 'Person', ['person'], 'affiliation_person', true),
      reference('business', 'Business', ['business'], 'affiliation_business'),
      reference('location', 'Location', ['location'], 'affiliation_location'),
      text('role', 'Role'), text('title', 'Job title'), { key: 'start_date', label: 'Start date', type: 'date' },
      { key: 'end_date', label: 'End date', type: 'date' }, { key: 'preferred', label: 'Preferred', type: 'boolean' },
    ] },
  { role: 'address', key: 'nessie_address', singular: 'Address', plural: 'Addresses',
    description: 'A labelled registered, billing, delivery or other address belonging to a customer.', fields: [
      text('name', 'Name', true), { key: 'purpose', label: 'Purpose', type: 'select',
        options: ['registered', 'billing', 'delivery', 'other'] }, text('custom_label', 'Custom label'),
      { key: 'address', label: 'Address', type: 'location' },
      reference('entity', 'Customer', entityRoles, 'address_entity', true),
    ] },
  { role: 'financial_observation', key: 'nessie_financial_observation', singular: 'Financial observation',
    plural: 'Financial observations',
    description: 'One reported or estimated financial fact, with its period and source; observations are never summed.',
    fields: [text('name', 'Name', true), { key: 'metric', label: 'Metric', type: 'select',
      options: ['turnover', 'revenue', 'other'], required: true },
      { key: 'money', label: 'Amount and currency', type: 'currency', required: true },
      { key: 'period_start', label: 'Period start', type: 'date', required: true },
      { key: 'period_end', label: 'Period end', type: 'date', required: true },
      { key: 'observed_on', label: 'Observed on', type: 'date', required: true }, text('source', 'Source', true),
      { key: 'basis', label: 'Basis', type: 'select', options: ['reported', 'estimated'], required: true },
      reference('entity', 'Customer', entityRoles, 'observation_entity', true), text('notes', 'Notes'),
    ] },
  { role: 'social', key: 'nessie_social', singular: 'Social profile', plural: 'Social profiles',
    description: 'A labelled social or web address belonging to a customer; no credentials or scraping.', fields: [
      text('name', 'Name', true), text('network', 'Network'), { key: 'url', label: 'URL', type: 'url', required: true },
      reference('entity', 'Customer', entityRoles, 'social_entity', true),
    ] },
]
export const profileRelationKey = (role: ClientRelationRole): string => `nessie_${role}`

/** DeepCRM's dedicated form uses this exact, bounded local-clock value, not a UTC timestamp. */
export const clientOpeningHoursJsonSchema = () => {
  const interval = { type: 'object', additionalProperties: false, required: ['start', 'end', 'endDayOffset'],
    properties: { start: { type: 'integer', minimum: 0, maximum: 1439 },
      end: { type: 'integer', minimum: 0, maximum: 1440 }, endDayOffset: { type: 'integer', enum: [0, 1] } } }
  const day = { type: 'object', additionalProperties: false, required: ['state', 'intervals'],
    properties: { state: { type: 'string', enum: ['unknown', 'closed', 'all_day', 'intervals'] },
      intervals: { type: 'array', maxItems: 8, items: interval } } }
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
  return { type: 'object', additionalProperties: false, required: ['timeZone', 'weekly', 'exceptions'],
    properties: { timeZone: { type: 'string', minLength: 1, maxLength: 100 },
      weekly: { type: 'object', additionalProperties: false, required: days,
        properties: Object.fromEntries(days.map((name) => [name, day])) },
      exceptions: { type: 'array', maxItems: 366, items: { type: 'object', additionalProperties: false,
        required: ['date', 'hours'], properties: { date: { type: 'string', format: 'date' }, hours: day } } } } }
}

/** JSONB reorders object keys; only the exact canonical Hours contract earns the typed presentation. */
export const openingHoursJsonSchemaMatches = (value: unknown): boolean => {
  try { return deepCrmArgumentsSha256({ schema: value })
    === deepCrmArgumentsSha256({ schema: clientOpeningHoursJsonSchema() }) }
  catch { return false }
}
