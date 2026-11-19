import type { Surface, SurfaceIntent } from './page-types'

/**
 * Tables live in Docs. The team's list is a page of the Docs section, one push
 * from its root, so a table is two deep and a row (the page a phone edits one
 * row on) three. A project's list is a page of that project's Docs, beside its
 * folders, and a table opened from it stays in the project.
 *
 * `import` and `deleted` are named before the table row so a table id can
 * never be read as either word; the table pattern refuses them too, so the
 * totality lint sees no shadowed path.
 * docs/standards/team-tables.md → "Where people find tables"
 */

// Import rows from a table's More menu names the table to add them to; the
// source, its sheet and a started import keep the step (transfer/import-address.ts).
const IMPORT_INTENT: SurfaceIntent = { state: ['into', 'document', 'upload', 'sheet', 'headings', 'import'] }
// The saved view shown is a tab, kept in the address.
const TABLE_INTENT: SurfaceIntent = { state: ['view'] }

export const createTablesSurfaces = (knowledgeRoot: string): Surface[] => {
  const list = `${knowledgeRoot}/tables`
  const toList = () => ({ label: 'Back to Tables', pathname: list })
  return [
    {
      depth: 1,
      fillsViewport: true,
      identityOf: () => 'tables',
      parentOf: () => ({ label: 'Back to Docs', pathname: knowledgeRoot }),
      pattern: /^\/knowledge-base\/tables$/,
      root: knowledgeRoot,
      section: 'knowledge',
      type: 'detail',
    },
    {
      depth: 2,
      fillsViewport: true,
      intent: IMPORT_INTENT,
      parentOf: toList,
      pattern: /^\/knowledge-base\/tables\/import$/,
      root: knowledgeRoot,
      section: 'knowledge',
      type: 'detail',
    },
    {
      depth: 2,
      fillsViewport: true,
      parentOf: toList,
      pattern: /^\/knowledge-base\/tables\/deleted$/,
      root: knowledgeRoot,
      section: 'knowledge',
      type: 'detail',
    },
    {
      depth: 2,
      // The grid owns its own scroller; the page itself never scrolls.
      fillsViewport: true,
      identityOf: (match) => `table:${match[1]}`,
      intent: TABLE_INTENT,
      parentOf: toList,
      pattern: /^\/knowledge-base\/tables\/(?!import$|deleted$)([^/]+)$/,
      root: knowledgeRoot,
      section: 'knowledge',
      type: 'detail',
    },
    {
      depth: 3,
      fillsViewport: true,
      identityOf: (match) => `table-row:${match[1]}:${match[2]}`,
      parentOf: (match) => ({ label: 'Back to table', pathname: `${list}/${match[1]}` }),
      pattern: /^\/knowledge-base\/tables\/([^/]+)\/rows\/([^/]+)$/,
      root: knowledgeRoot,
      section: 'knowledge',
      type: 'detail',
    },
  ]
}

/**
 * A project's tables, pushed over that project's Docs: the list (only the
 * project's tables), its import, a table and a row. The project's page and
 * menu stay around them, as they do around its Docs.
 */
export const createProjectTablesSurfaces = (projectsRoot: string): Surface[] => {
  const toList = (match: RegExpMatchArray) => ({
    label: 'Back to Tables', pathname: `${projectsRoot}/${match[1]}/docs/tables`,
  })
  return [
    {
      depth: 2,
      fillsViewport: true,
      identityOf: (match) => `project-tables:${match[1]}`,
      parentOf: (match) => ({ label: 'Back to Docs', pathname: `${projectsRoot}/${match[1]}/docs` }),
      pattern: /^\/projects\/([^/]+)\/docs\/tables$/,
      root: projectsRoot,
      section: 'projects',
      type: 'detail',
    },
    {
      depth: 3,
      fillsViewport: true,
      intent: IMPORT_INTENT,
      parentOf: toList,
      pattern: /^\/projects\/([^/]+)\/docs\/tables\/import$/,
      root: projectsRoot,
      section: 'projects',
      type: 'detail',
    },
    {
      depth: 3,
      fillsViewport: true,
      identityOf: (match) => `table:${match[2]}`,
      intent: TABLE_INTENT,
      parentOf: toList,
      pattern: /^\/projects\/([^/]+)\/docs\/tables\/(?!import$)([^/]+)$/,
      root: projectsRoot,
      section: 'projects',
      type: 'detail',
    },
    {
      depth: 4,
      fillsViewport: true,
      identityOf: (match) => `table-row:${match[2]}:${match[3]}`,
      parentOf: (match) => ({
        label: 'Back to table', pathname: `${projectsRoot}/${match[1]}/docs/tables/${match[2]}`,
      }),
      pattern: /^\/projects\/([^/]+)\/docs\/tables\/([^/]+)\/rows\/([^/]+)$/,
      root: projectsRoot,
      section: 'projects',
      type: 'detail',
    },
  ]
}
