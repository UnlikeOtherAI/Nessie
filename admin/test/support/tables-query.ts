import type { TableColumn } from '@nessie/schemas'
import { queryFields } from '../../src/components/features/tables/query/fields'

// A Venues table for the query tests: a column of every kind the popovers treat differently.

let position = 0
export const column = (key: string, name: string, kind: TableColumn['kind'], options: Record<string, unknown> = {}) => {
  position += 1
  return {
    id: `7e000000-0000-4000-8000-${String(position).padStart(12, '0')}`, key, name, description: '',
    required: false, unique: false, position, createdAt: '2026-11-01T00:00:00Z', createdBy: 'user:a', removedAt: null,
    removedBy: null, kind, options,
  } as unknown as TableColumn
}

export const VENUE_COLUMNS: TableColumn[] = [
  column('name', 'Name', 'text', { format: 'plain' }),
  column('town', 'Town', 'text', { format: 'plain' }),
  column('category', 'Category', 'enum', { choices: [{ code: 'food', label: 'Food' },
    { code: 'drink', label: 'Drink' }, { code: 'events', label: 'Events' }] }),
  column('email', 'Email', 'text', { format: 'email' }),
  column('seats', 'Seats', 'integer', {}),
  column('spend', 'Spend', 'decimal', { scale: 2 }),
  column('opened', 'Opened', 'date', {}),
  column('seen', 'Seen', 'instant', {}),
  column('researched', 'Researched', 'boolean', {}),
]

export const venueFields = () => queryFields(VENUE_COLUMNS)

export const OTHER_TABLES = [
  { id: '7e000000-0000-4000-8000-0000000000aa', key: 'protected', name: 'Protected accounts' },
]
