import { COMMS_CUSTOMER_IMPORT_LIMITS, type AuthorizedActionContext, type CommsCustomerImportMapping,
  type CommsCustomerImportPeople, type CommsCustomerImportPerson, type CommsCustomerImportProperty } from '@nessie/schemas'
import { convertImportRows } from './conversion.js'
import type { CustomerImportDeps } from './deps.js'
import { CustomerImportError } from './errors.js'
import type { CustomerImportSourceRow } from './parser.js'
import { assertImportRead } from './preparation.js'
import { importNameKeys } from '@nessie/team-admin'
import { openImportStaging, selectedImportRows } from './staging.js'
import { loadCustomerImport } from './store.js'

const DETAILS = 3
const TEXT = 300
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : value === null ? '' : String(value)
const clip = (value: string): string => value.length > TEXT ? `${value.slice(0, TEXT - 1)}…` : value

/**
 * How one staged row reads to the person checking it: the cells that make the
 * name, in name order, then the first few other cells that will be saved. It
 * is the source's own text, shown the same whether the row can be added or not.
 */
export const describeImportRow = (
  row: CustomerImportSourceRow, mappings: CommsCustomerImportMapping[], nameKeys: string[],
): Pick<CommsCustomerImportPerson, 'name' | 'details'> => {
  const mapped = mappings.filter((mapping) => mapping.destination.kind !== 'ignore')
    .slice().sort((a, b) => a.column - b.column)
  const keyOf = (mapping: CommsCustomerImportMapping): string =>
    mapping.destination.kind === 'ignore' ? '' : mapping.destination.key
  const cell = (mapping: CommsCustomerImportMapping): string => text(row.values[mapping.column])
  const name = nameKeys.flatMap((key) => mapped.filter((mapping) => keyOf(mapping) === key).map(cell))
    .filter(Boolean).join(' ')
  const details = mapped.filter((mapping) => !nameKeys.includes(keyOf(mapping))).map(cell).filter(Boolean)
  return { name: clip(name), details: details.slice(0, DETAILS).map(clip) }
}

const blankRow = (row: CustomerImportSourceRow): boolean => row.values.every((value) => !text(value))

/**
 * The staged people, a page at a time, for the review before anything is
 * written: every row with something in it, in source order, with the reason a
 * row cannot be added where there is one. Read from the encrypted staging as
 * its owner, so it answers only until the import ends, is cancelled or lapses.
 */
export const listCustomerImportPeople = async (
  deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
  afterOrdinal = 0, limit: number = COMMS_CUSTOMER_IMPORT_LIMITS.peoplePage,
): Promise<CommsCustomerImportPeople> => {
  const { batch } = await loadCustomerImport(deps, actor, id)
  const stage = openImportStaging(deps.encryption, batch)
  assertImportRead(stage)
  if (!batch.mappingHash) throw new CustomerImportError(409, 'IMPORT_MAPPING_REQUIRED', 'Save the column mapping first.')
  const properties: CommsCustomerImportProperty[] = stage.properties
  const rows = selectedImportRows(stage)
  const filled = rows.filter((row) => !blankRow(row))
  const converted = convertImportRows({ rows, mappings: stage.mappings, properties })
  const nameKeys = importNameKeys(batch.provider, properties)
  const page = filled.filter((row) => row.ordinal > afterOrdinal).slice(0, limit)
  const last = page.at(-1)?.ordinal
  return {
    people: page.map((row) => {
      const result = converted.get(row.ordinal)!
      return {
        ordinal: row.ordinal, ...describeImportRow(row, stage.mappings, nameKeys),
        issue: 'values' in result ? null : {
          code: result.code ?? 'INVALID', reason: result.reason ?? 'This row cannot be added.', propertyKey: result.propertyKey,
        },
      }
    }),
    nextCursor: last !== undefined && filled.some((row) => row.ordinal > last) ? last : null,
    total: filled.length,
    addable: filled.filter((row) => 'values' in converted.get(row.ordinal)!).length,
    blank: rows.length - filled.length,
  }
}
