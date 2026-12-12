import {
  TABLE_DEFAULT_LIMITS, type TableActorDisplay, type TableColumn, type TableDetailResponse, type TableListItem,
  type TableView,
} from '@nessie/schemas'

// Clearly invented data for the Tables fixture: venues in towns that do not
// exist, a team and people that are nobody, and an agent called Scout.

export const NOW = Date.now()
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

export const ORG = '7a000000-0000-4000-8000-000000000001'
export const TEAM = '7a000000-0000-4000-8000-000000000002'
export const USER = '7a000000-0000-4000-8000-000000000003'
export const PROJECT = {
  public: '7a000000-0000-4000-8000-0000000000a1',
  events: '7a000000-0000-4000-8000-0000000000e1',
}

export const TABLE_ID = {
  venues: '7b000000-0000-4000-8000-000000000001',
  suppliers: '7b000000-0000-4000-8000-000000000002',
  applicants: '7b000000-0000-4000-8000-000000000003',
  stock: '7b000000-0000-4000-8000-000000000004',
  deleted: '7b000000-0000-4000-8000-000000000005',
  plain: '7b000000-0000-4000-8000-000000000006',
  created: '7b000000-0000-4000-8000-000000000007',
}
export const VIEW_ID = {
  research: '7c000000-0000-4000-8000-000000000001', hollowmere: '7c000000-0000-4000-8000-000000000002',
  byTown: '7c000000-0000-4000-8000-000000000003',
}

const person = (name: string, id = USER): TableActorDisplay => ({ actor: `user:${id}`, kind: 'user', id, name })
export const ASHA = person('Asha Vellacott')
export const MIRO = person('Miro Tannick', '7a000000-0000-4000-8000-000000000004')
export const SCOUT: TableActorDisplay = {
  actor: 'agent:7a000000-0000-4000-8000-000000000005', kind: 'agent', id: '7a000000-0000-4000-8000-000000000005',
  name: 'Scout',
}

type ItemInput = {
  id: string; key: string; name: string; description?: string; rows: number; columns?: number
  project?: { id: string; name: string } | null; by?: TableActorDisplay; minutes?: number
  deleted?: { by: TableActorDisplay; minutes: number }
}

export const item = ({ by = SCOUT, columns = 6, deleted, description = '', id, key, minutes = 120, name, project = null,
  rows }: ItemInput): TableListItem => ({
  id, key, name, description, projectId: project?.id ?? null, rowCount: rows, columnCount: columns, schemaVersion: 3,
  createdAt: ago(60 * 24 * 20), createdBy: ASHA.actor, updatedAt: ago(minutes), updatedBy: by.actor,
  deletedAt: deleted ? ago(deleted.minutes) : null, deletedBy: deleted ? deleted.by.actor : null,
  project: project ? { id: project.id, name: project.name } : null, updatedByDisplay: by,
  deletedByDisplay: deleted ? deleted.by : null,
})

const VENUES = item({ id: TABLE_ID.venues, key: 'venues', name: 'Venues', description: 'One venue we might sell to',
  rows: 4_340, columns: 8 })

export const RETURNING: TableListItem[] = [
  VENUES,
  item({ id: TABLE_ID.suppliers, key: 'suppliers', name: 'Suppliers', description: 'One company we buy from',
    rows: 86, by: MIRO, minutes: 60 * 26 }),
  item({ id: TABLE_ID.applicants, key: 'applicants', name: 'Applicants', description: 'One person applying to join',
    rows: 212, project: { id: PROJECT.events, name: 'Riverside events' }, by: ASHA, minutes: 35 }),
  item({ id: TABLE_ID.stock, key: 'stock', name: 'Stock', rows: 1_208, project: { id: PROJECT.public, name: 'Public sector' },
    minutes: 60 * 24 * 9 }),
]

const MORE_NAMES = ['Tasting rooms', 'Market stalls', 'Ferry crossings', 'Orchards', 'Bakeries', 'Lighthouses',
  'Bandstands', 'Cider presses', 'Boatyards']
export const MANY: TableListItem[] = [...RETURNING, ...MORE_NAMES.map((name, index) => item({
  id: `7d000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, key: name.toLowerCase().replace(/\W+/g, '_'),
  name, rows: 40 + index * 17, minutes: 90 + index * 300,
}))]

export const DELETED = item({ id: TABLE_ID.deleted, key: 'old_leads', name: 'Old leads', rows: 640,
  deleted: { by: ASHA, minutes: 60 * 24 * 5 } })

const column = (position: number, key: string, name: string, kind: TableColumn['kind'],
  options: Record<string, unknown> = {}): TableColumn => ({
  id: `7e000000-0000-4000-8000-${String(position).padStart(12, '0')}`, key, name, description: '', required: false,
  unique: false, position, createdAt: ago(60 * 24 * 20), createdBy: ASHA.actor, removedAt: null, removedBy: null,
  kind, options,
}) as unknown as TableColumn

export const COLUMNS: TableColumn[] = [
  column(1, 'name', 'Name', 'text', { format: 'plain' }),
  column(2, 'town', 'Town', 'text', { format: 'plain' }),
  column(3, 'category', 'Category', 'enum', { choices: [{ code: 'food', label: 'Food' }, { code: 'drink', label: 'Drink' },
    { code: 'events', label: 'Events' }] }),
  column(4, 'email', 'Email', 'text', { format: 'email' }),
  column(5, 'capacity', 'Capacity', 'integer'),
  column(6, 'researched', 'Researched', 'boolean'),
]

const view = (id: string, name: string, position: number, where: TableView['query']['where']): TableView => ({
  id, tableId: TABLE_ID.venues, name, position,
  query: { version: '0', mode: 'records', from: 'venues', ...(where ? { where } : {}), take: 200 },
  layout: { hiddenColumns: [], widths: {}, footer: {} },
  createdAt: ago(60 * 24 * 3), createdBy: ASHA.actor, updatedAt: ago(60 * 24 * 3), updatedBy: ASHA.actor,
})

export const VIEWS: TableView[] = [
  view(VIEW_ID.research, 'To research', 1, { kind: 'predicate', field: 'researched', op: 'eq', value: false }),
  view(VIEW_ID.hollowmere, 'Hollowmere only', 2, { kind: 'predicate', field: 'town', op: 'eq', value: 'Hollowmere' }),
  {
    ...view(VIEW_ID.byTown, 'By town', 3, undefined),
    query: { version: '0', mode: 'aggregate', from: 'venues', dimensions: [{ kind: 'field', field: 'town' }],
      metrics: [{ id: 'rows', op: 'count' }], take: 1_000 },
  },
]

export const detailOf = (table: TableListItem, extra: Partial<TableDetailResponse> = {}): TableDetailResponse => ({
  table, columns: COLUMNS, views: table.id === TABLE_ID.venues ? VIEWS : [],
  access: { canEdit: true, canWidenToTeam: true }, limits: TABLE_DEFAULT_LIMITS, ...extra,
})

export const PLAIN = item({ id: TABLE_ID.plain, key: 'tasting_notes', name: 'Tasting notes', rows: 0, columns: 3,
  project: { id: PROJECT.public, name: 'Public sector' }, by: ASHA, minutes: 3 })

export const PROJECTS = [
  { id: PROJECT.public, name: 'Public sector' },
  { id: PROJECT.events, name: 'Riverside events' },
].map((project) => ({ ...project, avatarEmoji: null, avatarAttachmentId: null, organizationId: ORG, teamId: TEAM,
  visibility: 'protected', memberCount: 4, createdAt: ago(60 * 24 * 90), archivedAt: null, description: null }))

export const TEAM_RECORD = { id: TEAM, name: 'Harbour Lane Sales', projectId: PROJECT.public, callProvider: 'jitsi',
  memberCount: 6, externallyManaged: false, createdAt: ago(60 * 24 * 200),
  callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false } }
