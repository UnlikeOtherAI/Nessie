import type { HubSpotSyncDirection, HubSpotSyncField } from '@nessie/schemas'
import { HubSpotSyncError, type SchemaField } from './protocol.js'

const DEEP_TYPES: Record<HubSpotSyncField['codec'], string[]> = {
  text: ['text', 'rich_text', 'email', 'phone', 'url', 'domain'],
  name: ['personal_name'],
  location: ['location'],
  list: ['text', 'email', 'phone', 'url', 'domain'],
  number: ['number', 'percent'],
  boolean: ['boolean'],
  date: ['date'],
  datetime: ['datetime'],
  currency: ['currency'],
  option: ['select', 'status'],
  json: ['json'],
}
const HUBSPOT_TYPES: Record<HubSpotSyncField['codec'], string[]> = {
  text: ['string'],
  name: ['string'],
  location: ['string', 'number'],
  list: ['string'],
  number: ['number'],
  boolean: ['bool'],
  date: ['date', 'datetime'],
  datetime: ['datetime'],
  currency: ['number'],
  option: ['enumeration'],
  json: ['string', 'json'],
}

/** Actual CRM types and option IDs, never inferred meanings of labels. */
export const validateFieldMapping = (
  field: HubSpotSyncField,
  direction: HubSpotSyncDirection,
  schemas: Record<'hubspot' | 'deepcrm', SchemaField[]>,
): void => {
  const deep = schemas.deepcrm.find((attr) => attr.key === field.deepcrm)
  const hubspot = field.hubspot.map((key) => schemas.hubspot.find((attr) => attr.key === key))
  if (
    !deep ||
    !DEEP_TYPES[field.codec].includes(deep.type) ||
    hubspot.some((attr) => !attr || !HUBSPOT_TYPES[field.codec].includes(attr.type))
  ) {
    throw new HubSpotSyncError('FIELD_MAPPING_INVALID')
  }
  if (
    (deep.multi && !['list', 'option'].includes(field.codec)) ||
    (!['name', 'location', 'list', 'option'].includes(field.codec) && field.hubspot.length !== 1)
  ) {
    throw new HubSpotSyncError('MULTIPLE_VALUES_UNSUPPORTED')
  }
  if (field.codec !== 'option') return
  for (const option of field.options) {
    if (
      !deep.options.some((candidate) => candidate.id === option.deepcrm) ||
      !hubspot.some((attr) => attr?.options.some((candidate) => candidate.id === option.hubspot))
    ) {
      throw new HubSpotSyncError('OPTION_MAPPING_REQUIRED')
    }
  }
  if (
    direction !== 'from_hubspot' &&
    new Set(field.options.map((option) => option.deepcrm)).size !== field.options.length
  )
    throw new HubSpotSyncError('OPTION_MAPPING_AMBIGUOUS')
}
