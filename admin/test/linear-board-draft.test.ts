import assert from 'node:assert/strict'
import test from 'node:test'
import type { LinearBoardSetupRecord } from '@nessie/schemas'
import { createLinearBoardDraft, linearBoardDraftBody, linearBoardDraftReady }
  from '../src/pages/project/settings/linear-board-draft.js'

const setup: LinearBoardSetupRecord = { sourceId: 'source', configuration: null, boards: [], states: [],
  projects: [
    { id: 'active', name: 'Dodávky', archived: false, state: 'started' },
    { id: 'planned', name: 'Planned', archived: false, state: 'planned' },
    { id: 'done', name: 'Done', archived: false, state: 'completed' },
    { id: 'archived', name: 'Archived', archived: true, state: 'started' },
  ] }
const create = (value = setup) => createLinearBoardDraft(value, 'anchor', { aggregate: 'All', fallback: 'General' })

test('first setup preserves whole-team import and creates only active project routes on separate boards', () => {
  const draft = create()
  const body = linearBoardDraftBody(draft)
  assert.equal(body.projectIds, null)
  assert.deepEqual(body.projectRoutes.map(route => route.externalProjectId), ['active'])
  assert.equal(body.aggregate.boardId, null)
  assert.equal(body.fallback.boardId, null)
  assert.equal(body.projectRoutes[0]!.boardId, null)
})

test('selected-project import sends only selected active routes and requires a selection', () => {
  const draft = create()
  draft.scope = 'projects'
  draft.routes[0]!.selected = false
  assert.equal(linearBoardDraftReady(draft), false)
  assert.deepEqual(linearBoardDraftBody(draft).projectRoutes, [])
  draft.routes[0]!.selected = true
  assert.equal(linearBoardDraftReady(draft), true)
  assert.deepEqual(linearBoardDraftBody(draft).projectIds, ['active'])
})

test('returning setup restores cross-project All, custom board names and inactive historical routes', () => {
  const draft = create({ ...setup, configuration: {
    aggregateBoardId: 'all', fallback: { projectId: 'anchor', boardId: 'general' }, projectIds: ['active'],
    projectRoutes: [
      { externalProjectId: 'active', externalProjectName: 'Dodávky', projectId: 'dev', boardId: 'delivery', archived: false },
      { externalProjectId: 'done', externalProjectName: 'Old release', projectId: 'dev', boardId: 'history', archived: true },
    ],
  }, boards: [
    { id: 'all', projectId: 'overview', name: 'Everything we can read' },
    { id: 'general', projectId: 'anchor', name: 'General issues' },
    { id: 'delivery', projectId: 'dev', name: 'Product delivery' },
    { id: 'history', projectId: 'dev', name: 'Old release history' },
  ] })
  assert.deepEqual(draft.aggregate, { projectId: 'overview', boardId: 'all', name: 'Everything we can read' })
  assert.equal(draft.fallback.name, 'General issues')
  assert.equal(draft.routes[0]!.name, 'Product delivery')
  assert.equal(draft.routes[1]!.inactive, true)
  assert.equal(draft.routes[1]!.selected, false)
  assert.deepEqual(linearBoardDraftBody(draft).projectIds, ['active'])
  assert.equal(linearBoardDraftBody(draft).projectRoutes[1]!.boardId, 'history')
})

test('a configured board cannot be claimed by two destinations', () => {
  const draft = create()
  draft.aggregate.boardId = 'same-board'
  draft.fallback.boardId = 'same-board'
  assert.equal(linearBoardDraftReady(draft), false)
})
