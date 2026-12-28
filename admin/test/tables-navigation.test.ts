import assert from 'node:assert/strict'
import test from 'node:test'

import { internalDocumentLink } from '../src/lib/document-link'
import { configureTeamPath } from '../src/lib/team-path'
import { NAV_ITEMS } from '../src/navigation/nav-items'
import { surfaceParent, surfaceScreen } from '../src/navigation/surface-lookup'
import { matchSurface } from '../src/navigation/surfaces'
import { finderRootGroups } from '../src/components/features/knowledge/finder/FinderRootColumn'
import { projectSectionIdFromPathname } from '../src/navigation/project-sections'
import {
  tablePagePath, tablesPathsFor, tablesProjectIdFromPathname, TEAM_TABLES_PATHS,
} from '../src/components/features/tables/paths'

const TABLE = '0f1e2d3c-4b5a-4968-8776-655443322110'
const PROJECT = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'

test('Tables is not a rail section: it lives in Docs', () => {
  assert.equal(NAV_ITEMS.some((item) => (item.id as string) === 'tables'), false)
  const docs = NAV_ITEMS.find((item) => item.id === 'knowledge')!
  for (const path of ['/knowledge-base/tables', '/knowledge-base/tables/deleted', `/knowledge-base/tables/${TABLE}`,
    `/knowledge-base/tables/${TABLE}/rows/r1`]) {
    assert.equal(docs.isActive(path), true, path)
    assert.equal(matchSurface(path)?.surface.section, 'knowledge', path)
  }
})

test('the team list is a page of Docs, a table one push deeper, a row two, and each Back says where it goes', () => {
  assert.equal(surfaceScreen('/knowledge-base/tables')?.depth, 1)
  assert.deepEqual(surfaceParent('/knowledge-base/tables'), { label: 'Back to Docs', pathname: '/knowledge-base' })
  for (const path of ['/knowledge-base/tables/import', '/knowledge-base/tables/deleted', `/knowledge-base/tables/${TABLE}`]) {
    assert.equal(surfaceScreen(path)?.depth, 2, path)
    assert.deepEqual(surfaceParent(path), { label: 'Back to Tables', pathname: '/knowledge-base/tables' })
  }
  assert.equal(surfaceScreen(`/knowledge-base/tables/${TABLE}/rows/r1`)?.depth, 3)
  assert.deepEqual(surfaceParent(`/knowledge-base/tables/${TABLE}/rows/r1`),
    { label: 'Back to table', pathname: `/knowledge-base/tables/${TABLE}` })
  assert.equal(matchSurface(`/knowledge-base/tables/${TABLE}`)?.surface.fillsViewport, true)
})

test("a project's tables are pushed over its Docs and stay in the project", () => {
  const list = `/projects/${PROJECT}/docs/tables`
  assert.equal(matchSurface(list)?.surface.section, 'projects')
  assert.equal(projectSectionIdFromPathname(list), 'docs')
  assert.deepEqual(surfaceParent(list), { label: 'Back to Docs', pathname: `/projects/${PROJECT}/docs` })
  for (const path of [`${list}/import`, `${list}/${TABLE}`]) {
    assert.equal(matchSurface(path)?.surface.section, 'projects', path)
    assert.deepEqual(surfaceParent(path), { label: 'Back to Tables', pathname: list })
  }
  assert.deepEqual(surfaceParent(`${list}/${TABLE}/rows/r1`), { label: 'Back to table', pathname: `${list}/${TABLE}` })
})

test('the screen decides which list its links go back to', () => {
  assert.equal(tablesProjectIdFromPathname(`/knowledge-base/tables/${TABLE}`), null)
  assert.equal(tablesProjectIdFromPathname(`/projects/${PROJECT}/docs/tables/${TABLE}`), PROJECT)
  assert.equal(tablesProjectIdFromPathname(`/projects/${PROJECT}/docs`), null)
  const project = tablesPathsFor(PROJECT)
  assert.equal(project.list, `/projects/${PROJECT}/docs/tables`)
  assert.equal(project.table(TABLE), `/projects/${PROJECT}/docs/tables/${TABLE}`)
  assert.equal(project.row(TABLE, 'r1'), `/projects/${PROJECT}/docs/tables/${TABLE}/rows/r1`)
  assert.equal(project.importInto(TABLE), `/projects/${PROJECT}/docs/tables/import?into=${TABLE}`)
  // Recently deleted is the team's wherever it is opened from, and a link always names the team address.
  assert.equal(project.deleted, TEAM_TABLES_PATHS.deleted)
  assert.equal(tablePagePath(TABLE), `/knowledge-base/tables/${TABLE}`)
})

test('a copied table link retains the selected team and saved view', () => {
  configureTeamPath('/sales')
  try {
    assert.equal(internalDocumentLink(tablePagePath(TABLE)), `/sales/knowledge-base/tables/${TABLE}`)
    assert.equal(internalDocumentLink(tablePagePath(TABLE, 'view/a')), `/sales/knowledge-base/tables/${TABLE}?view=view%2Fa`)
  } finally {
    configureTeamPath('')
  }
})

test("Docs' first column offers Tables only where the deployment has them on", () => {
  const root = {
    agentHomes: [], agentHomesTruncated: false, myDocuments: { spaceId: 'mine' }, projects: [], shared: [],
    sharedTruncated: false, sharedWithMeCount: 0,
  } as unknown as Parameters<typeof finderRootGroups>[0]
  const ids = (tables: boolean) => finderRootGroups(root, { tables })[0]!.rows.map((row) => row.id)
  assert.deepEqual(ids(true), ['virtual:latest', 'virtual:shared', 'mine', 'virtual:tables', 'virtual:agents'])
  assert.deepEqual(ids(false), ['virtual:latest', 'virtual:shared', 'mine', 'virtual:agents'])
})
