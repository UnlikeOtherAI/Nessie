import { createHmac } from 'node:crypto'
import type { EncryptionKeyRing } from '@nessie/runtime'
import type { HubSpotSyncField, HubSpotSyncSide } from '@nessie/schemas'
import { z } from 'zod'

import { LOCATION_PARTS, locationValue } from './location.js'
import { HubSpotSyncError, type SchemaField, type SyncRecord } from './protocol.js'

const object = (value: unknown): Record<string, unknown> => z.record(z.unknown()).parse(value)
const text = (value: unknown): string => z.string().parse(value)
const empty = (value: unknown): boolean => value === null || value === undefined || value === ''
const sequence = (value: unknown): unknown[] => (empty(value) ? [] : Array.isArray(value) ? value : [value])
export const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([left], [right]) => left.localeCompare(right)))
      : entry,
  )
const iso = (value: unknown): string => {
  const date = new Date(typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : text(value))
  if (Number.isNaN(date.getTime())) throw new HubSpotSyncError('DATE_INVALID')
  return date.toISOString()
}

const decimal = (amount: string): string => {
  if (!/^-?\d+(\.\d{1,4})?$/.test(amount)) throw new HubSpotSyncError('CURRENCY_INVALID')
  const negative = amount.startsWith('-')
  const [whole, fraction = ''] = (negative ? amount.slice(1) : amount).split('.')
  const integer = whole!.replace(/^0+(?=\d)/, '')
  const tail = fraction.replace(/0+$/, '')
  return `${negative && (integer !== '0' || tail) ? '-' : ''}${integer}${tail ? `.${tail}` : ''}`
}

/** Convert structural field types into one lossless comparison representation. */
export const fieldValue = (record: SyncRecord, field: HubSpotSyncField, schema: SchemaField[]): unknown => {
  if (record.redacted.includes(field.deepcrm)) throw new HubSpotSyncError('FIELD_REDACTED')
  const deep = record.side === 'deepcrm'
  const values = deep
    ? sequence(record.values[field.deepcrm])
    : field.hubspot.flatMap((key) => {
        const value = record.values[key]
        return schema.find((attr) => attr.key === key)?.multi && typeof value === 'string'
          ? value.split(';')
          : sequence(value)
      })
  if (!values.length) return null
  const value = values[0]
  switch (field.codec) {
    case 'name': {
      if (deep) {
        const name = object(value)
        if (name.first || name.last) return { first: name.first ?? '', last: name.last ?? '' }
        return { full: text(name.full) }
      }
      return { first: record.values[field.hubspot[0]!] ?? '', last: record.values[field.hubspot[1]!] ?? '' }
    }
    case 'location':
      if (deep) return locationValue(value)
      return locationValue(
        Object.fromEntries(
          field.hubspot.flatMap((key, index) => {
            const entry = record.values[key]
            return empty(entry) ? [] : [[LOCATION_PARTS[index]!, index >= 6 ? Number(entry) : entry]]
          }),
        ),
      )
    case 'list':
      return values.map(text).filter(Boolean)
    case 'option': {
      const options = values.map((entry) => {
        if (deep) return text(entry)
        const match = field.options.find((option) => option.hubspot === entry)
        if (!match) throw new HubSpotSyncError('OPTION_MAPPING_REQUIRED')
        return match.deepcrm
      })
      return options.sort()
    }
    case 'number': {
      const number = Number(value)
      if (!Number.isFinite(number)) throw new HubSpotSyncError('NUMBER_INVALID')
      return number
    }
    case 'currency': {
      if (deep) {
        const currency = z.object({ amount: z.string(), currency: z.string() }).parse(value)
        if (currency.currency !== field.currency) throw new HubSpotSyncError('CURRENCY_MISMATCH')
        return { ...currency, amount: decimal(currency.amount) }
      }
      if (!field.currency) throw new HubSpotSyncError('CURRENCY_REQUIRED')
      if (!/^-?\d+(\.\d{1,4})?$/.test(text(value))) throw new HubSpotSyncError('CURRENCY_INVALID')
      return { amount: decimal(text(value)), currency: field.currency }
    }
    case 'boolean':
      if (value === true || value === 'true') return true
      if (value === false || value === 'false') return false
      throw new HubSpotSyncError('BOOLEAN_INVALID')
    case 'date':
      return iso(value).slice(0, 10)
    case 'datetime':
      return iso(value)
    case 'json': {
      let decoded = value
      if (typeof decoded === 'string') {
        try {
          decoded = JSON.parse(decoded)
        } catch {
          throw new HubSpotSyncError('JSON_INVALID')
        }
      }
      if (Buffer.byteLength(stableJson(decoded)) > 65_536) throw new HubSpotSyncError('JSON_TOO_LARGE')
      return decoded
    }
    case 'text':
      return text(value)
  }
}

/** Encode without truncating lists, splitting names or changing currencies. */
export const encodeField = (
  side: HubSpotSyncSide,
  field: HubSpotSyncField,
  value: unknown,
  schema: SchemaField[],
): Record<string, unknown> => {
  const keys = side === 'deepcrm' ? [field.deepcrm] : field.hubspot
  const target = schema.find((attr) => attr.key === keys[0])
  if (!target?.writable) throw new HubSpotSyncError('FIELD_NOT_WRITABLE')
  if (value === null) return Object.fromEntries(keys.map((key) => [key, side === 'hubspot' ? '' : null]))
  if (side === 'deepcrm') {
    if ((field.codec === 'list' || field.codec === 'option') && !target.multi) {
      const entries = sequence(value)
      if (entries.length > 1) throw new HubSpotSyncError('MULTIPLE_VALUES_UNSUPPORTED')
      return { [field.deepcrm]: entries[0] ?? null }
    }
    return { [field.deepcrm]: value }
  }
  if (field.codec === 'location') {
    const location = locationValue(value)
    if (
      Object.keys(location).some(
        (key) => LOCATION_PARTS.indexOf(key as (typeof LOCATION_PARTS)[number]) >= keys.length,
      )
    )
      throw new HubSpotSyncError('MULTIPLE_VALUES_UNSUPPORTED')
    return Object.fromEntries(keys.map((key, index) => [key, String(location[LOCATION_PARTS[index]!] ?? '')]))
  }
  if (field.codec === 'name') {
    const name = object(value)
    if (name.full && !name.first && !name.last) throw new HubSpotSyncError('NAME_COMPONENTS_REQUIRED')
    if (keys.length !== 2) throw new HubSpotSyncError('NAME_MAPPING_REQUIRED')
    return { [keys[0]!]: name.first ?? '', [keys[1]!]: name.last ?? '' }
  }
  if (field.codec === 'list' || field.codec === 'option') {
    const entries = sequence(value).map((entry) => {
      if (field.codec === 'list') return text(entry)
      const option = field.options.find((candidate) => candidate.deepcrm === entry)
      if (!option) throw new HubSpotSyncError('OPTION_MAPPING_REQUIRED')
      return option.hubspot
    })
    if (target.multi) return { [keys[0]!]: entries.join(';') }
    if (entries.length > keys.length) throw new HubSpotSyncError('MULTIPLE_VALUES_UNSUPPORTED')
    return Object.fromEntries(keys.map((key, index) => [key, entries[index] ?? '']))
  }
  if (field.codec === 'currency') return { [keys[0]!]: object(value).amount }
  if (field.codec === 'json')
    return { [keys[0]!]: keys[0] === 'hubspot_email_metadata' ? value : stableJson(value) }
  return { [keys[0]!]: typeof value === 'boolean' || typeof value === 'number' ? String(value) : value }
}

const Baseline = z.object({
  keyVersion: z.string(),
  fields: z.record(z.object({ hubspot: z.string(), deepcrm: z.string() })),
})
export type FieldBaseline = z.infer<typeof Baseline>
export const baselineDigest = (
  ring: EncryptionKeyRing,
  version: string,
  scope: string,
  field: string,
  value: unknown,
): string | null => {
  const root = ring.keys[version]
  if (!root) return null
  return createHmac('sha256', root)
    .update(`nessie:hubspot-sync:${scope}:${field}:`)
    .update(stableJson(value))
    .digest('hex')
}
export const makeBaseline = (
  ring: EncryptionKeyRing,
  scope: string,
  fields: HubSpotSyncField[],
  records: Record<HubSpotSyncSide, SyncRecord>,
  schemas: Record<HubSpotSyncSide, SchemaField[]>,
): FieldBaseline => ({
  keyVersion: ring.activeVersion,
  fields: Object.fromEntries(
    fields.map((field) => [
      field.deepcrm,
      Object.fromEntries(
        (['hubspot', 'deepcrm'] as const).map((side) => [
          side,
          baselineDigest(
            ring,
            ring.activeVersion,
            scope,
            field.deepcrm,
            fieldValue(records[side], field, schemas[side]),
          )!,
        ]),
      ) as { hubspot: string; deepcrm: string },
    ]),
  ),
})
export type TransferPlan = { patches: Record<HubSpotSyncSide, Record<string, unknown>>; conflicts: string[] }
export const planFields = (input: {
  fields: HubSpotSyncField[]
  direction: 'to_hubspot' | 'from_hubspot' | 'both'
  records: Record<HubSpotSyncSide, SyncRecord>
  schemas: Record<HubSpotSyncSide, SchemaField[]>
  ring: EncryptionKeyRing
  scope: string
  baseline?: unknown
  choices?: Record<string, HubSpotSyncSide>
}): TransferPlan => {
  const baseline = Baseline.safeParse(input.baseline)
  const patches: TransferPlan['patches'] = { hubspot: {}, deepcrm: {} }
  const conflicts: string[] = []
  for (const field of input.fields) {
    if (input.records.deepcrm.redacted.includes(field.deepcrm)) throw new HubSpotSyncError('FIELD_REDACTED')
    const values = {
      hubspot: fieldValue(input.records.hubspot, field, input.schemas.hubspot),
      deepcrm: fieldValue(input.records.deepcrm, field, input.schemas.deepcrm),
    }
    if (stableJson(values.hubspot) === stableJson(values.deepcrm)) continue
    let source: HubSpotSyncSide | undefined =
      input.direction === 'both'
        ? input.choices?.[field.deepcrm]
        : input.direction === 'to_hubspot'
          ? 'deepcrm'
          : 'hubspot'
    if (!source && baseline.success) {
      const changed = (['hubspot', 'deepcrm'] as const).filter((side) => {
        const digest = baselineDigest(
          input.ring,
          baseline.data.keyVersion,
          input.scope,
          field.deepcrm,
          values[side],
        )
        return digest === null || digest !== baseline.data.fields[field.deepcrm]?.[side]
      })
      if (changed.length === 1) source = changed[0]
    }
    if (!source) {
      conflicts.push(field.deepcrm)
      continue
    }
    const destination = source === 'hubspot' ? 'deepcrm' : 'hubspot'
    Object.assign(
      patches[destination],
      encodeField(destination, field, values[source], input.schemas[destination]),
    )
  }
  if (Object.keys(patches.hubspot).length && input.records.deepcrm.visibility !== 'team') {
    throw new HubSpotSyncError('PRIVATE_RECORD_EXPORT_FORBIDDEN', 403)
  }
  return { patches, conflicts }
}
