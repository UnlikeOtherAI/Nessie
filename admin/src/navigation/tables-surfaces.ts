import type { Surface } from './page-types'

/**
 * Tables: the team's lists, one page each. The section has no column of its
 * own — its root is the list of tables, a page like Search's — so a table is
 * one push deep and a row (the page a phone edits one row on) two.
 *
 * `/tables/import` and `/tables/deleted` are named before the table row so a
 * table id can never be read as either word; the table pattern refuses them
 * too, so the totality lint sees no shadowed path.
 * docs/plans/2026-11-17-team-databases/interface.md → "Where it lives"
 */
export const createTablesSurfaces = (tablesRoot: string): Surface[] => [
  {
    depth: 0,
    fillsViewport: true,
    pattern: /^\/tables$/,
    root: tablesRoot,
    section: 'tables',
    type: 'root',
  },
  {
    depth: 1,
    fillsViewport: true,
    // Import rows from a table's More menu names the table to add them to; the
    // source, its sheet and a started import keep the step (transfer/import-address.ts).
    intent: { state: ['into', 'document', 'upload', 'sheet', 'headings', 'import'] },
    parentOf: () => ({ label: 'Back to Tables', pathname: tablesRoot }),
    pattern: /^\/tables\/import$/,
    root: tablesRoot,
    section: 'tables',
    type: 'detail',
  },
  {
    depth: 1,
    fillsViewport: true,
    parentOf: () => ({ label: 'Back to Tables', pathname: tablesRoot }),
    pattern: /^\/tables\/deleted$/,
    root: tablesRoot,
    section: 'tables',
    type: 'detail',
  },
  {
    depth: 1,
    // The grid owns its own scroller; the page itself never scrolls.
    fillsViewport: true,
    identityOf: (match) => `table:${match[1]}`,
    // The saved view shown is a tab, kept in the address.
    intent: { state: ['view'] },
    parentOf: () => ({ label: 'Back to Tables', pathname: tablesRoot }),
    pattern: /^\/tables\/(?!import$|deleted$)([^/]+)$/,
    root: tablesRoot,
    section: 'tables',
    type: 'detail',
  },
  {
    depth: 2,
    fillsViewport: true,
    identityOf: (match) => `table-row:${match[1]}:${match[2]}`,
    parentOf: (match) => ({ label: 'Back to table', pathname: `${tablesRoot}/${match[1]}` }),
    pattern: /^\/tables\/([^/]+)\/rows\/([^/]+)$/,
    root: tablesRoot,
    section: 'tables',
    type: 'detail',
  },
]
