import { APP_CATEGORY_LABELS, type AppCategory, type AppListResponse, type AppSummaryRecord } from '@nessie/schemas'

/**
 * A small app catalogue for the one job this suite gives the Apps page: being
 * photographed before and after its shelf, grid and toolbar were extracted for
 * the Agent Store to share (docs/plans/2026-10-05-agent-store/04-ui.md →
 * "Shared with the App Store"). Three categories, one of them longer than a
 * collapsed shelf, a featured strip, and enough connected apps for Installed.
 */

const SHELF_LIMIT = 12
const PAGE_LIMIT = 48

const id = (index: number): string => `a0000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const app = (
  index: number,
  category: AppCategory,
  name: string,
  overrides: Partial<AppSummaryRecord> = {},
): AppSummaryRecord => ({
  aliases: [],
  appSource: 'mcp_registry',
  authMethod: 'oauth2',
  categories: [category],
  connectionCount: 0,
  displayName: name,
  distribution: 'remote',
  featured: false,
  featuredOrder: null,
  iconUrl: null,
  id: id(index),
  locked: false,
  managedByIntegration: false,
  name: name.toLowerCase().replace(/\s+/g, '-'),
  primaryCategory: category,
  promptCount: null,
  resourceCount: null,
  shortDescription: `${name} for the fixture: one line that is long enough to wrap onto a second line of the card.`,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  state: 'available',
  tags: [],
  toolCount: 4 + (index % 9),
  trustLevel: index % 4 === 0 ? 'verified' : 'community',
  vendor: 'Fixture Works',
  ...overrides,
})

const named = (category: AppCategory, prefix: string, count: number, start: number): AppSummaryRecord[] =>
  Array.from({ length: count }, (_, offset) => app(start + offset, category, `${prefix} ${offset + 1}`))

const communication = named('communication', 'Chatter', 14, 1)
const development = named('development', 'Forge', 9, 101)
const productivity = named('productivity', 'Planner', 3, 201)

communication[0] = { ...communication[0]!, featured: true, featuredOrder: 1, trustLevel: 'nessie' }
communication[1] = { ...communication[1]!, connectionCount: 1, state: 'connected' }
development[0] = {
  ...development[0]!, connectionCount: 2, featured: true, featuredOrder: 2, state: 'multiple_accounts',
}
development[1] = { ...development[1]!, connectionCount: 1, state: 'auth_expired' }
productivity[0] = {
  ...productivity[0]!, distribution: 'builtin', featured: true, featuredOrder: 3, trustLevel: 'nessie',
}

const ALL: AppSummaryRecord[] = [...communication, ...development, ...productivity]
const ORDER: AppCategory[] = ['communication', 'development', 'productivity']

const counted = (apps: readonly AppSummaryRecord[]): AppListResponse['categories'] =>
  ORDER
    .map((category) => ({
      category,
      count: apps.filter((entry) => entry.primaryCategory === category).length,
      label: APP_CATEGORY_LABELS[category],
    }))
    .filter((entry) => entry.count > 0)

/** `GET /api/apps` as the store's server answers it: narrowed and counted there, never here. */
export const answerApps = (search: URLSearchParams): AppListResponse => {
  const query = (search.get('query') ?? '').trim().toLowerCase()
  const category = search.get('category') as AppCategory | null
  const installed = search.get('installed') === 'true'
  const offset = Number(search.get('offset') ?? '0')

  const visible = ALL.filter((entry) => !installed || entry.connectionCount > 0)
  const matching = query ? visible.filter((entry) => entry.displayName.toLowerCase().includes(query)) : visible
  const totals = {
    installedCount: ALL.filter((entry) => entry.connectionCount > 0).length,
    totalCount: ALL.length,
  }
  const featured = ALL.filter((entry) => entry.featured)

  if (query) {
    return { apps: matching.slice(0, 100), categories: counted(matching), featured, ...totals }
  }
  if (category) {
    const shelf = matching.filter((entry) => entry.primaryCategory === category)
    return { apps: shelf.slice(offset, offset + PAGE_LIMIT), categories: counted(matching), featured, ...totals }
  }
  if (installed) {
    return { apps: matching.slice(offset, offset + PAGE_LIMIT), categories: counted(matching), featured, ...totals }
  }
  return {
    apps: ORDER.flatMap((entry) => matching.filter((row) => row.primaryCategory === entry).slice(0, SHELF_LIMIT)),
    categories: counted(matching),
    featured,
    ...totals,
  }
}
