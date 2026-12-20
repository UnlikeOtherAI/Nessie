import type { Prisma, PrismaClient } from '@prisma/client'
import { parseExactReferences, searchTerms, type EntitySearchGenerator, type SearchHit } from '@nessie/retrieval'
import { buildEntityPath, type AuthorizedActionContext, type SearchPassage } from '@nessie/schemas'

import { loadNessieDuplicateFilter } from '../nessie-apps/listing.js'
import { readyAppIconUrl, STORE_CATALOG_SELECT, type StoreCatalogRow } from './app-presenter.js'
import { searchStoreApps } from './app-search.js'
import { storeCatalogWhere } from './app-store-visibility.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TITLE_MAX = 300
const WORD = /[\p{L}\p{M}\p{N}]+/gu

const and = (...clauses: Prisma.McpCatalogEntryWhereInput[]): Prisma.McpCatalogEntryWhereInput => ({ AND: clauses })

/** The app's name, or else one of its aliases, where a word of the query starts a word. */
const appPassage = (row: StoreCatalogRow, terms: readonly string[]): SearchPassage | null => {
  const named = (text: string) => [...text.toLowerCase().matchAll(WORD)]
    .some((word) => terms.some((term) => word[0].startsWith(term)))
  const name = row.displayName ?? row.label
  if (named(name)) return { text: name.slice(0, 400), field: 'name', label: null }
  const alias = row.aliases.find(named)
  return alias ? { text: alias.slice(0, 400), field: 'name', label: null } : null
}

/**
 * Apps in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5):
 * the App Store's own ranked search (`searchStoreApps`), whose visibility rule
 * is compiled from `storeCatalogWhere` into the one ranking query before its
 * limit, so an app this viewer cannot see never takes a place. It leaves out
 * public duplicates of Nessie's connectors as the store's search does. An
 * exact id goes through the same clause, so a hidden, missing or another
 * organisation's app answers alike. Whether the viewer may use the App Store at
 * all is the team's Admin section, decided by the caller's set.
 */
export const createAppSearchGenerator = (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): EntitySearchGenerator<'app'> => ({
  kind: 'app',
  authority: 'local',
  usesQueryVector: false,
  search: async ({ query, take }) => {
    const exactIds = query.exactIds.filter((id) => UUID.test(id))
    const words = parseExactReferences(query.text).remainder.trim()
    if (!query.lexical && exactIds.length === 0) return { state: 'searched', hits: [] }
    const duplicates = await loadNessieDuplicateFilter(prisma)
    const storeWhere = storeCatalogWhere(actorContext)
    const where = duplicates ? and(storeWhere, duplicates) : storeWhere
    const [exact, found] = await Promise.all([
      exactIds.length > 0
        ? prisma.mcpCatalogEntry.findMany({ where: and(where, { id: { in: exactIds } }), select: { id: true },
          orderBy: { id: 'asc' } })
        : Promise.resolve([]),
      query.lexical
        ? searchStoreApps(prisma, { where, query: words, connectedIds: [], limit: take })
        : Promise.resolve({ ids: [] as string[] }),
    ])
    const exactSet = new Set(exact.map((row) => row.id))
    const order = [...exactSet, ...found.ids.filter((id) => !exactSet.has(id))].slice(0, take)
    if (order.length === 0) return { state: 'searched', hits: [] }
    // The card read asks the same clause again.
    const rows: StoreCatalogRow[] = await prisma.mcpCatalogEntry.findMany({
      where: and(where, { id: { in: order } }), select: STORE_CATALOG_SELECT,
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    const terms = searchTerms(words)
    return {
      state: 'searched',
      hits: order.flatMap((id): SearchHit<'app'>[] => {
        const row = byId.get(id)
        if (!row) return []
        const context = row.shortDescription ?? row.description
        return [{
          card: {
            ref: { kind: 'app', id: row.id },
            title: (row.displayName ?? row.label).slice(0, TITLE_MAX),
            context: context ? context.slice(0, TITLE_MAX) : null,
            state: null,
            updatedAt: null,
            destination: buildEntityPath('app', { id: row.id, slug: row.slug }),
            visual: { type: 'app', iconUrl: readyAppIconUrl(row) },
          },
          passage: appPassage(row, terms),
          exact: exactSet.has(row.id),
          basis: null,
        }]
      }),
    }
  },
})
