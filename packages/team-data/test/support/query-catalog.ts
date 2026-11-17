import type { TableColumn } from '@nessie/schemas'

import type { TableCatalog, TableCatalogColumn } from '../../src/index.js'

// Catalogs for the query tests: a venue list and a list of protected
// addresses, with every kind. Physical names follow storage.md.

const AT = '2026-11-01T00:00:00Z'
let serial = 0
const hex = (length: number): string => {
  serial += 1
  return serial.toString(16).padStart(length, '0')
}
const uuid = (): string => `00000000-0000-4000-8000-${hex(12)}`

type Spec = { key: string; kind: TableColumn['kind']; options?: TableColumn['options'] }

export const column = (spec: Spec, position: number): TableCatalogColumn => {
  const options = spec.options ?? (spec.kind === 'text' ? { format: 'plain' } : {})
  return {
    id: uuid(), key: spec.key, name: spec.key.replace(/_/g, ' '), description: '', required: false, unique: false,
    position, createdAt: AT, createdBy: 'system', removedAt: null, removedBy: null,
    kind: spec.kind, options, physical: `c_${hex(12)}`,
  } as TableCatalogColumn
}

export const catalogOf = (key: string, specs: readonly Spec[]): TableCatalog => ({
  table: {
    id: uuid(), key, name: key, description: '', projectId: null, rowCount: 0, columnCount: specs.length,
    schemaVersion: 1, createdAt: AT, createdBy: 'system', updatedAt: AT, updatedBy: 'system',
    deletedAt: null, deletedBy: null, physical: `t_${hex(12)}`,
  },
  columns: specs.map((spec, index) => column(spec, index + 1)),
})

export const venuesCatalog = (): TableCatalog => catalogOf('venues', [
  { key: 'name', kind: 'text' },
  { key: 'email', kind: 'text', options: { format: 'email' } },
  { key: 'city', kind: 'text' },
  { key: 'status', kind: 'enum', options: { choices: [{ code: 'open', label: 'Open' },
    { code: 'closed', label: 'Closed' }] } },
  { key: 'seats', kind: 'integer' },
  { key: 'spend', kind: 'decimal' },
  { key: 'vip', kind: 'boolean' },
  { key: 'opened', kind: 'date' },
  { key: 'visited', kind: 'instant' },
])

export const protectedCatalog = (): TableCatalog => catalogOf('protected', [
  { key: 'email', kind: 'text' },
  { key: 'seats', kind: 'integer' },
])

/** The physical name of a column by key, for asserting compiled text. */
export const physicalOf = (catalog: TableCatalog, key: string): string => {
  const found = catalog.columns.find((candidate) => candidate.key === key)
  if (!found) throw new Error(`no column ${key}`)
  return found.physical
}
