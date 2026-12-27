import { createConnectedBoardSourceFixtures, ids } from '../connected-board-sources/fixtures.mjs'

export { ids }

export const uuid = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const names = ['To do', 'In progress', 'Review', 'Backlog', 'Done']
const categories = ['todo', 'in_progress', 'review', 'todo', 'done']
const makeBoard = () => ({
  id: ids.localBoard, projectId: ids.project, name: 'Main board', systemNameKey: null, iconEmoji: null,
  isDefault: true, archivedAt: null, managedSourceId: null, position: 0, filter: { sources: 'all' },
  columns: names.map((name, index) => ({ id: uuid(index), boardId: ids.localBoard, name,
    systemNameKey: null, category: categories[index], position: index, iconEmoji: null, stateBindings: [] })),
})
const makeTypes = () => ['Bug', 'Feature', 'Epic'].map((name, index) => ({
  id: uuid(index + 10), boardId: ids.localBoard, projectId: ids.project, name,
  systemNameKey: null, color: ['#ef4444', '#22c55e', '#8b5cf6'][index],
  icon: ['bug', 'feature', 'epic'][index], role: index === 2 ? 'epic' : 'standard',
  position: index, taskCount: 0, createdAt: '2026-11-10T12:00:00.000Z',
}))
const ordered = (items) => [...items].sort((a, b) => a.position - b.position)
const applyMove = (items, item, position) => {
  const next = ordered(items).filter(entry => entry.id !== item.id)
  next.splice(Math.min(position, next.length), 0, item)
  next.forEach((entry, index) => { entry.position = index })
}
export const createBoardSettingsFixtures = (connected = false) => {
  const base = createConnectedBoardSourceFixtures()
  const board = makeBoard(), types = makeTypes(), writes = []
  const sharingTeams = [
    { teamId: uuid(60), organizationId: ids.organization, orgName: 'North Studio', label: 'Design' },
    { teamId: uuid(61), organizationId: uuid(62), orgName: 'Harbour Group', label: 'Delivery' },
    { teamId: uuid(63), organizationId: uuid(62), orgName: 'Harbour Group', label: 'Operations' },
  ].map(team => ({ ...team, canGrant: true, access: null }))
  let rejectMove = false, rejectRename = false
  let heldRename
  const sources = [{ ...base.detail, id: ids.source, boardId: connected ? board.id : ids.board, provider: 'jira',
    name: 'Jira delivery', stateMapping: [
      { category: 'todo', externalStateId: 'open', externalStateName: 'Open', isDefaultForCategory: true },
      { category: 'in_progress', externalStateId: 'working', externalStateName: 'Working', isDefaultForCategory: true },
    ] }, { ...base.detail, id: uuid(99), boardId: ids.board, name: 'Other board source',
    stateMapping: [{ category: 'todo', externalStateId: 'other', externalStateName: 'Unrelated',
      isDefaultForCategory: true }] }]
  const respond = async (route, request) => {
    const path = new URL(request.url()).pathname, method = request.method()
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json',
      body: JSON.stringify(status < 400 ? { data } : { error: { code: 'TEST_ERROR', message: 'Refused' } }) })
    // Use the base fixture's schema-checked owner and selected team.
    if (path === '/api/v1/identity/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'sandstone', canManageOrganization: true, canManageTeam: true })
    if (path === `/api/v1/tasks/projects/${ids.project}/boards`) return json([{ ...board, columns: ordered(board.columns) }])
    if (method === 'PATCH' && path === `/api/v1/tasks/projects/${ids.project}/boards/${board.id}`) {
      const patch = request.postDataJSON()
      writes.push({ id: board.id, ...patch })
      Object.assign(board, patch)
      return json(board)
    }
    if (path === `/api/v1/tasks/projects/${ids.project}/boards/${board.id}/sharing`) {
      if (method === 'GET') return json({ teams: sharingTeams, canEdit: true })
      const { teamId, organizationId, access, previousAccess } = request.postDataJSON()
      const target = sharingTeams.find(team => team.teamId === teamId && team.organizationId === organizationId)
      if (method !== 'PUT' || !target || target.access !== previousAccess) return json(null, 409)
      target.access = access
      return json({ ok: true })
    }
    if (path === `/api/v1/tasks/projects/${ids.project}/sources`) return json(sources)
    const column = board.columns.find(item => path.endsWith(`/columns/${item.id}`))
    const type = types.find(item => path.endsWith(`/types/${item.id}`))
    if (method === 'PATCH' && (column || type)) {
      const patch = request.postDataJSON(), item = column ?? type
      writes.push({ id: item.id, ...patch })
      if (column && 'name' in patch && heldRename) {
        const waiting = heldRename
        heldRename = undefined
        await waiting
      }
      if (('position' in patch && rejectMove) || ('name' in patch && rejectRename)) {
        rejectMove = false; rejectRename = false
        return json(null, 500)
      }
      if ('position' in patch) applyMove(column ? board.columns : types, item, patch.position)
      Object.assign(item, patch)
      return json(item)
    }
    if (method === 'POST' && path.endsWith(`/boards/${board.id}/columns`)) {
      const patch = request.postDataJSON()
      writes.push(patch)
      const added = { ...board.columns[0], ...patch, id: uuid(6), systemNameKey: null,
        stateBindings: [], position: board.columns.length }
      board.columns.push(added)
      return json(added)
    }
    if (path.endsWith(`/boards/${board.id}/types`)) return json({ types: ordered(types) })
    return base.respond(route, request)
  }
  return { board, types, writes, sources, respond,
    holdNextRename: () => {
      const { promise, resolve } = Promise.withResolvers()
      heldRename = promise
      return resolve
    },
    rejectNextMove: () => { rejectMove = true }, rejectNextRename: () => { rejectRename = true } }
}
