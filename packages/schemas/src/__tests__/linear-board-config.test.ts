import assert from 'node:assert/strict'
import test from 'node:test'
import { LinearBoardConfigSchema, linearIssueDestination, linearIssueRouteMatches } from '../linear-board-config.js'

const uuid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const config = () => LinearBoardConfigSchema.parse({
  aggregateBoardId: uuid(1), fallback: { projectId: uuid(10), boardId: uuid(2) }, projectIds: null,
  projectRoutes: [{ externalProjectId: 'linear-project', externalProjectName: 'Engineering',
    projectId: uuid(11), boardId: uuid(3), archived: false }],
})

test('one provider issue has one canonical route; All never supplies a home or publication authority', () => {
  const routes = config()
  assert.deepEqual(linearIssueDestination(routes, null), { projectId: uuid(10), boardId: uuid(2), archived: false })
  assert.equal(linearIssueRouteMatches({ config: routes, externalProjectId: 'linear-project',
    projectId: uuid(11), boardId: uuid(3) }), true)
  for (const [projectId, boardId] of [[uuid(10), uuid(1)], [uuid(10), uuid(3)], [uuid(11), uuid(2)]] as const) {
    assert.equal(linearIssueRouteMatches({ config: routes, externalProjectId: 'linear-project', projectId, boardId }), false)
  }
})

test('selected-project scope excludes unselected and unprojected issues without manufacturing a route', () => {
  const routes = { ...config(), projectIds: ['linear-project'] }
  assert.equal(linearIssueDestination(routes, 'unselected'), null)
  assert.equal(linearIssueDestination(routes, null), null)
  assert.ok(linearIssueDestination(routes, 'linear-project'))
})

test('a retained archived project preserves its route but grants no new live work or publication', () => {
  const routes = config()
  routes.projectRoutes[0]!.archived = true
  assert.equal(linearIssueDestination(routes, 'linear-project')?.boardId, uuid(3))
  assert.equal(linearIssueRouteMatches({ config: routes, externalProjectId: 'linear-project',
    projectId: uuid(11), boardId: uuid(3) }), false)
})

test('ambiguous destinations and missing selected routes are rejected at the shared boundary', () => {
  const routes = config()
  for (const invalid of [
    { ...routes, aggregateBoardId: routes.fallback.boardId },
    { ...routes, projectRoutes: [...routes.projectRoutes, routes.projectRoutes[0]] },
    { ...routes, projectIds: ['not-configured'] },
    { ...routes, projectRoutes: [{ ...routes.projectRoutes[0], boardId: routes.aggregateBoardId }] },
  ]) assert.equal(LinearBoardConfigSchema.safeParse(invalid).success, false)
})


test('managed move targets require one current exact state from the ticket source', async () => {
  const { managedColumnTargetState } = await import('../managed-board-target.js')
  const link = { sourceId: 'source', validStateIds: ['todo', 'review'] }
  const binding = { sourceId: 'source', externalStateId: 'todo' }
  assert.equal(managedColumnTargetState(link, { stateBindings: [binding] }, 'source'), 'todo')
  assert.equal(managedColumnTargetState(link, { stateBindings: [binding], sourceStateRetired: true }, 'source'), null)
  assert.equal(managedColumnTargetState(link, { stateBindings: [{ ...binding, externalStateId: 'foreign' }] }, 'source'), null)
  assert.equal(managedColumnTargetState(link, { stateBindings: [binding] }, 'other-source'), null)
  assert.equal(managedColumnTargetState(null, { stateBindings: [binding] }, 'source'), null)
  assert.equal(managedColumnTargetState(link, { stateBindings: [binding, binding] }, 'source'), null)
})
