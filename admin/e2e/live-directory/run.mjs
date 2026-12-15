import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels as baseChannels, createReadCacheFixtures, ids, sidebar, task as baseTask } from '../read-cache/fixtures.mjs'

const output = process.env.LIVE_DIRECTORY_EVIDENCE_DIR
if (!output) throw new Error('Set LIVE_DIRECTORY_EVIDENCE_DIR outside the worktree')
const before = process.env.LIVE_DIRECTORY_BASELINE === '1'
const revision = before ? 'before' : 'after'
const at = '2026-10-22T12:00:00.000Z'
const newPersonId = '83000000-0000-4000-8000-000000000887'
const personSubject = 'uoa-opaque-live-person'
const person = { id: sidebar.personId, uoaSub: personSubject, email: null, displayName: 'Jakub Rafaj',
  role: 'member', createdAt: at, updatedAt: at, channelIds: [sidebar.personDmId] }
const personDm = { ...baseChannels[0], id: sidebar.personDmId, defaultThreadId: sidebar.personDmThreadId,
  label: 'Direct Message', slug: null, type: 'dm', visibility: 'private', scope: undefined,
  dmUserId: sidebar.personId, memberRole: 'member', lastMessageAt: at }
const newAgentId = '83000000-0000-4000-8000-000000000888'
const newProjectId = '83000000-0000-4000-8000-000000000889'
const newChannelId = '83000000-0000-4000-8000-000000000890'
const project = { id: ids.project, organizationId: ids.org, name: 'Delivery', avatarEmoji: null,
  avatarAttachmentId: null, memberCount: 1, channelCount: 2, teamCount: 1, createdAt: at }
const projectEntry = (row) => ({ access: 'full', id: row.id, name: row.name, description: null,
  visibility: 'public', members: [], project: row, viewerIsMember: true })
const agent = { id: sidebar.agentId, name: 'Sales agent', role: 'Sales', status: 'idle', visibility: 'team',
  lastActivityAt: at, todosEnabled: false, createdAt: at, updatedAt: at, channelIds: [sidebar.dmId] }
const agentDm = { ...baseChannels[0], id: sidebar.dmId, defaultThreadId: sidebar.dmThreadId,
  label: 'Sales agent', slug: null, type: 'dm', visibility: 'private',
  scope: undefined, memberRole: 'member', lastMessageAt: at }

const setup = async (browser, name, state) => {
  const base = createReadCacheFixtures()
  const reads = []
  const sockets = new Set()
  const publish = (event, data) => {
    const frame = JSON.stringify({ type: 'event', event, data, ts: new Date().toISOString() })
    for (const socket of state.sockets) socket.send(frame)
  }
  const route = async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    reads.push({ path, method })
    const json = (data, meta) => route.fulfill({ json: { data, ...(meta ? { meta } : {}) } })
    if (path === '/api/v1/agents') return json(state.agents,
      url.searchParams.has('listTab') ? { hasMore: false, nextCursor: null, prevCursor: null } : null)
    if (path === `/api/v1/agents/${agent.id}`) {
      if (method === 'PUT') {
        state.agents[0] = { ...state.agents[0], ...request.postDataJSON() }
        await json(state.agents[0])
        if (!before) publish('directory.updated', { kind: 'agent', id: agent.id })
        return
      }
      return json(state.agents[0])
    }
    if (path === `/api/v1/agents/${newAgentId}`) return json(state.agents.find((row) => row.id === newAgentId))
    if (path === '/api/v1/identity/users') return json(state.users)
    if (path === '/api/v1/tasks/assignees') return json(state.users.map(row => ({ id: row.id, displayName: row.displayName })))
    if (path.endsWith('/tasks') && path.includes('/boards/')) return json({ tasks: [{ ...baseTask,
      title: 'Customer handoff', assigneeUserId: person.id, assigneeName: state.users.find(row => row.id === person.id)?.displayName ?? null,
      ownerUserId: person.id, ownerName: state.users.find(row => row.id === person.id)?.displayName ?? null,
    }, { ...baseTask, id: '83000000-0000-4000-8000-000000000892', title: 'Agent follow-up', position: 1,
      assigneeAgentId: agent.id, assigneeName: state.agents[0].name }], truncated: false, epics: [] })
    if (path.startsWith('/api/v1/identity/users/by-subject/')) {
      const row = state.users.find((user) => user.uoaSub === decodeURIComponent(path.split('/').at(-1)))
      return row ? json(row) : route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Person not found' } } })
    }
    if (path === '/api/v1/tasks/projects') return json([state.project, ...state.projects])
    if (path === '/api/v1/identity/teams') return json([{ id: ids.team, name: 'Team', projectId: ids.project,
      projectIds: [ids.project, ...state.projects.map(row => row.id)], memberCount: 1, callProvider: 'jitsi', createdAt: at }])
    if (path === '/api/v1/tasks/projects/directory') return json([state.project, ...state.projects].map(projectEntry),
      { hasMore: false, nextCursor: null, prevCursor: null })
    if (path === `/api/v1/tasks/projects/${ids.project}`) return json(projectEntry(state.project))
    if (path === `/api/v1/tasks/projects/${newProjectId}`) return state.projects.length
      ? json(projectEntry(state.projects[0])) : route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } })
    if (path === '/api/v1/messaging/channels') return json([...state.channels, agentDm])
    const channel = state.channels.find((row) => path === `/api/v1/messaging/channels/${row.id}`)
    if (channel) return json({ access: 'full', channel, viewerIsMember: channel.viewerIsMember })
    if (path === `/api/v1/messaging/channels/${newChannelId}`) return route.fulfill({ status: 404,
      json: { error: { code: 'NOT_FOUND' } } })
    if (path === '/api/v1/messaging/favorites') return json([{ targetId: agent.id, targetType: 'agent', createdAt: at }])
    if (path.endsWith('/conversation-summaries') || path.endsWith('/conversations')) return json([],
      { hasMore: false, nextCursor: null, prevCursor: null })
    if (path.endsWith('/messages') && path.includes(baseChannels[0].defaultThreadId)) return json([{
      id: '83000000-0000-4000-8000-000000000999', threadId: baseChannels[0].defaultThreadId,
      role: 'assistant', userId: null, agentId: agent.id, content: 'I can help with this customer.',
      createdAt: at, reactions: [], rootMessageId: null,
    }, { id: '83000000-0000-4000-8000-000000000997', threadId: baseChannels[0].defaultThreadId,
      role: 'user', userId: person.id, author: { id: person.id, displayName: state.users.find(row => row.id === person.id)?.displayName ?? null },
      content: 'I have the customer notes.', createdAt: at, reactions: [], rootMessageId: null,
    }], { hasMore: false, nextCursor: null, prevCursor: null })
    if (path === '/api/v1/workflows/settings/scoped') return json({ settings: [] })
    if (path === `/api/v1/agents/${agent.id}/docs`) return json({ coreDocuments: [], documents: [] })
    if (path === `/api/v1/agents/${agent.id}/store`) return json({ publishable: false,
      notPublishableReason: 'not_yours_to_edit', audiences: [], listing: null, openVersion: null, origin: null })
    return base.respond(route)
  }
  const context = await openViewportContext(browser, { name, route, token: 'live-directory-fixture' })
  const opened = await context.newPage()
  const consoleErrors = []
  opened.page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  await opened.page.addInitScript((id) => localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
    JSON.stringify({ [id]: true })), agent.id)
  await opened.page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => {
    sockets.add(socket)
    state.sockets.add(socket)
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw))
      if (message.type === 'set_subscriptions') socket.send(JSON.stringify({
        type: 'subscribed', scopes: message.scopes, snapshot: { agents: [] },
      }))
      if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }))
    })
    socket.onClose(() => { sockets.delete(socket); state.sockets.delete(socket) })
  })
  return { ...opened, reads, consoleErrors, publish, close: context.close }
}

const results = []
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const state = { agents: [{ ...agent }], project: { ...project }, projects: [],
      channels: [...baseChannels.map((row) => ({ ...row })), { ...personDm }],
      users: [{ id: ids.user, displayName: 'Reader', email: 'reader@example.test', role: 'owner',
        createdAt: at, updatedAt: at, channelIds: baseChannels.map((row) => row.id) }, { ...person }],
      sockets: new Set() }
    const observer = await setup(browser, name, state)
    const detail = await setup(browser, name, state)
    const list = await setup(browser, name, state)
    const author = await setup(browser, name, state)
    const menu = observer.page
    const capture = async (page, screen) => {
      await page.bringToFront()
      await page.waitForTimeout(200)
      return page.screenshot({ path: resolve(output, `${revision}-${name}-${screen}.png`) })
    }
    try {
      await menu.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
      await menu.getByRole('button', { name: 'New conversation with Sales agent', exact: true }).waitFor()
      await detail.page.goto(`${ADMIN_URL}/admin/agents/${agent.id}`, { waitUntil: 'domcontentloaded' })
      await detail.page.getByRole('heading', { name: 'Sales agent', exact: true }).waitFor()
      await list.page.goto(`${ADMIN_URL}/admin/agents?scope=shared`, { waitUntil: 'domcontentloaded' })
      await list.page.getByText('Sales agent', { exact: true }).first().waitFor()
      await capture(list.page, 'agents-list-initial')
      await capture(detail.page, 'agent-detail-initial')
      await capture(menu, 'channels-initial')
      await author.page.goto(`${ADMIN_URL}/channels/${baseChannels[0].id}`, { waitUntil: 'domcontentloaded' })
      await author.page.getByText('I can help with this customer.', { exact: true }).waitFor()
      await author.page.locator('[data-message-id="83000000-0000-4000-8000-000000000999"]')
        .getByText('Sales agent', { exact: true }).waitFor()
      await Promise.all([menu, detail.page, list.page, author.page].map(page => page.waitForLoadState('networkidle')))
      await capture(author.page, 'agent-message-initial')
      const messageReads = author.reads.filter(({ path }) => path.endsWith('/messages')).length
      const collectionReads = observer.reads.filter(({ path }) => path === '/api/v1/agents').length
      // A different authenticated view writes through the same REST boundary
      // as the editable field; both already-open views must consume its event.
      await detail.page.evaluate(async ({ id, name }) => {
        const response = await fetch(`/api/v1/agents/${id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(`rename failed: ${response.status}`)
      }, { id: agent.id, name: 'The Sales Guy' })
      const expectedName = before ? 'Sales agent' : 'The Sales Guy'
      await menu.getByRole('button', { name: `New conversation with ${expectedName}`, exact: true }).waitFor()
      await detail.page.getByRole('heading', { name: expectedName, exact: true }).waitFor()
      if (before) await menu.waitForTimeout(800)
      assert.equal(observer.reads.filter(({ path }) => path === '/api/v1/agents').length, collectionReads)
      await capture(menu, 'channels-renamed')
      await capture(detail.page, 'agent-detail-renamed')
      await list.page.getByText(expectedName, { exact: true }).first().waitFor()
      await capture(list.page, 'agents-list-renamed')
      await author.page.locator('[data-message-id="83000000-0000-4000-8000-000000000999"]')
        .getByText(expectedName, { exact: true }).waitFor()
      await capture(author.page, 'agent-message-renamed')
      assert.equal(author.reads.filter(({ path }) => path.endsWith('/messages')).length, messageReads)
      if (!before) assert.equal(observer.reads.filter(({ path }) => path === `/api/v1/agents/${agent.id}`).length, 1)
      {
        state.agents.push({ ...agent, id: newAgentId, name: 'New colleague', channelIds: [] })
        observer.publish('directory.updated', { kind: 'agent', id: newAgentId })
        if (!before) await list.page.getByText('New colleague', { exact: true }).first().waitFor()
        else await list.page.waitForTimeout(800)
        await capture(list.page, 'agents-list-added')
      }
      await menu.goto(`${ADMIN_URL}/channels/${baseChannels[0].id}`, { waitUntil: 'domcontentloaded' })
      await menu.getByText('I can help with this customer.', { exact: true }).waitFor()
      await menu.getByText('The Sales Guy', { exact: true }).first().waitFor()
      await capture(menu, 'channel-message-author')
      // Re-mounting is deliberate only between separate screenshot journeys;
      // the rename assertion above ran with both pages already mounted.
      await menu.goto(`${ADMIN_URL}/projects`, { waitUntil: 'domcontentloaded' })
      await menu.getByText('Delivery', { exact: true }).first().waitFor()
      await menu.waitForLoadState('networkidle')
      const projectReads = observer.reads.filter(({ path }) => path === '/api/v1/tasks/projects').length
      state.project = { ...state.project, name: 'Customer delivery' }
      observer.publish('directory.updated', { kind: 'project', id: ids.project })
      await menu.getByText(before ? 'Delivery' : 'Customer delivery', { exact: true }).first().waitFor()
      if (before) await menu.waitForTimeout(800)
      assert.equal(observer.reads.filter(({ path }) => path === '/api/v1/tasks/projects').length, projectReads)
      await capture(menu, 'projects-renamed')
      state.projects.push({ ...state.project, id: newProjectId, name: 'Field rollout', teamId: ids.team, channelCount: 0 })
      observer.publish('directory.updated', { kind: 'project', id: newProjectId })
      if (!before) await menu.getByText('Field rollout', { exact: true }).first().waitFor()
      else await menu.waitForTimeout(800)
      await capture(menu, 'project-added')
      // Each deletion starts from the same loaded victim on both source revisions.
      await menu.goto(`${ADMIN_URL}/projects`, { waitUntil: 'domcontentloaded' })
      await menu.getByText('Field rollout', { exact: true }).first().waitFor()
      await menu.waitForLoadState('networkidle')
      await capture(menu, 'project-delete-initial')
      const deleteProjectReads = observer.reads.filter(({ path }) => path === '/api/v1/tasks/projects').length
      state.projects = []
      observer.publish('directory.updated', { kind: 'project', id: newProjectId })
      if (!before) await menu.getByText('Field rollout', { exact: true }).first().waitFor({ state: 'hidden' })
      else await menu.waitForTimeout(800)
      assert.equal(observer.reads.filter(({ path }) => path === '/api/v1/tasks/projects').length, deleteProjectReads)
      await capture(menu, 'project-removed')
      await menu.goto(`${ADMIN_URL}/channels/${baseChannels[0].id}`, { waitUntil: 'domcontentloaded' })
      await menu.getByRole('heading', { name: 'General', exact: true }).waitFor()
      await menu.getByText('I have the customer notes.', { exact: true }).waitFor()
      await menu.waitForLoadState('networkidle')
      const channelReads = observer.reads.filter(({ path }) => path === '/api/v1/messaging/channels').length
      state.channels[0] = { ...state.channels[0], label: 'Customer planning' }
      observer.publish('directory.updated', { kind: 'channel', id: baseChannels[0].id })
      await menu.getByRole('heading', { name: before ? 'General' : 'Customer planning', exact: true }).waitFor()
      if (before) await menu.waitForTimeout(800)
      assert.equal(observer.reads.filter(({ path }) => path === '/api/v1/messaging/channels').length, channelReads)
      await capture(menu, 'channel-renamed')
      await author.page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
      await author.page.getByRole('button', { name: 'New conversation with The Sales Guy', exact: true }).waitFor()
      await author.page.waitForLoadState('networkidle')
      await capture(author.page, 'channel-create-initial')
      state.channels.push({ ...baseChannels[1], id: newChannelId, label: 'Field room', slug: 'field-room',
        defaultThreadId: '83000000-0000-4000-8000-000000000891', projectName: state.project.name })
      author.publish('directory.updated', { kind: 'channel', id: newChannelId })
      if (!before) await author.page.getByText('Field room', { exact: true }).first().waitFor()
      else await author.page.waitForTimeout(800)
      await capture(author.page, 'channel-added')
      await author.page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
      await author.page.getByText('Field room', { exact: true }).first().waitFor()
      await author.page.waitForLoadState('networkidle')
      await capture(author.page, 'channel-delete-initial')
      const deleteChannelReads = author.reads.filter(({ path }) => path === '/api/v1/messaging/channels').length
      state.channels = state.channels.filter(row => row.id !== newChannelId)
      author.publish('directory.updated', { kind: 'channel', id: newChannelId })
      if (!before) await author.page.getByText('Field room', { exact: true }).first().waitFor({ state: 'hidden' })
      else await author.page.waitForTimeout(800)
      assert.equal(author.reads.filter(({ path }) => path === '/api/v1/messaging/channels').length, deleteChannelReads)
      await capture(author.page, 'channel-removed')
      await menu.getByText('Jakub Rafaj', { exact: true }).first().waitFor()
      await capture(menu, 'person-message-initial')
      await detail.page.goto(`${ADMIN_URL}/channels/new`, { waitUntil: 'domcontentloaded' })
      const recipients = detail.page.getByRole('textbox', { name: 'To', exact: true })
      await recipients.fill('Jakub')
      await detail.page.getByText('Jakub Rafaj', { exact: true }).first().waitFor()
      await capture(detail.page, 'person-picker-initial')
      await list.page.goto(`${ADMIN_URL}/projects/${ids.project}/board`, { waitUntil: 'domcontentloaded' })
      await list.page.getByText('Customer handoff', { exact: true }).waitFor()
      await list.page.getByText('Agent follow-up', { exact: true }).waitFor()
      await list.page.waitForLoadState('networkidle')
      const boardTaskReads = list.reads.filter(({ path }) => path.endsWith('/tasks') && path.includes('/boards/')).length
      const assigneeReads = list.reads.filter(({ path }) => path === '/api/v1/tasks/assignees').length
      await capture(list.page, 'board-assignees-initial')
      await list.page.getByRole('button', { name: 'Filter board by assignee', exact: true }).click()
      await list.page.getByRole('dialog').getByText('Jakub Rafaj', { exact: true }).waitFor()
      await capture(list.page, 'board-filter-initial')
      const peopleReads = observer.reads.filter(({ path }) => path === '/api/v1/identity/users').length
      const authorMessageReads = observer.reads.filter(({ path }) => path.endsWith('/messages')).length
      state.users[1] = { ...state.users[1], displayName: 'Jakub Novák' }
      observer.publish('directory.updated', { kind: 'person', id: personSubject })
      const expectedPerson = before ? 'Jakub Rafaj' : 'Jakub Novák'
      await menu.locator('[data-message-id="83000000-0000-4000-8000-000000000997"]')
        .getByText(expectedPerson, { exact: true }).waitFor()
      await detail.page.getByText(expectedPerson, { exact: true }).first().waitFor()
      if (before) await menu.waitForTimeout(800)
      await capture(menu, 'person-message-renamed')
      await capture(detail.page, 'person-picker-renamed')
      await list.page.getByRole('dialog').getByText(expectedPerson, { exact: true }).waitFor()
      await capture(list.page, 'board-filter-renamed')
      await list.page.keyboard.press('Escape')
      await list.page.getByRole('dialog').waitFor({ state: 'hidden' })
      await list.page.getByText(expectedPerson, { exact: true }).first().waitFor()
      await capture(list.page, 'board-person-renamed')
      state.agents[0] = { ...state.agents[0], name: 'Field agent' }
      observer.publish('directory.updated', { kind: 'agent', id: agent.id })
      await list.page.getByText(before ? 'The Sales Guy' : 'Field agent', { exact: true }).first().waitFor()
      if (before) await list.page.waitForTimeout(800)
      await capture(list.page, 'board-agent-renamed')
      assert.equal(observer.reads.filter(({ path }) => path === '/api/v1/identity/users').length, peopleReads)
      assert.equal(observer.reads.filter(({ path }) => path.endsWith('/messages')).length, authorMessageReads)
      state.users.push({ ...person, id: newPersonId, uoaSub: 'uoa-new-live-person', displayName: 'New teammate' })
      observer.publish('directory.updated', { kind: 'person', id: 'uoa-new-live-person' })
      await recipients.fill('New teammate')
      if (!before) await detail.page.getByText('New teammate', { exact: true }).first().waitFor()
      else await detail.page.waitForTimeout(800)
      await capture(detail.page, 'person-picker-added')
      state.users.splice(1, 1)
      observer.publish('directory.updated', { kind: 'person', id: personSubject })
      await recipients.fill('Jakub')
      if (!before) await detail.page.getByText('Jakub Novák', { exact: true }).waitFor({ state: 'hidden' })
      else await detail.page.waitForTimeout(800)
      await capture(detail.page, 'person-picker-removed')
      if (!before) await menu.locator('[data-message-id="83000000-0000-4000-8000-000000000997"]')
        .getByText('Unknown user', { exact: true }).waitFor()
      await capture(menu, 'person-message-removed')
      if (!before) await list.page.getByText('Unknown user', { exact: true }).first().waitFor()
      await capture(list.page, 'board-person-removed')
      await list.page.getByRole('button', { name: 'Filter board by assignee', exact: true }).click()
      if (!before) await list.page.getByRole('dialog').getByText('Jakub Novák', { exact: true }).waitFor({ state: 'hidden' })
      await capture(list.page, 'board-filter-removed')
      assert.equal(list.reads.filter(({ path }) => path.endsWith('/tasks') && path.includes('/boards/')).length, boardTaskReads)
      assert.equal(list.reads.filter(({ path }) => path === '/api/v1/tasks/assignees').length, assigneeReads)
      assert.deepEqual(observer.errors, [])
      assert.deepEqual(detail.errors, [])
      assert.deepEqual(list.errors, [])
      assert.deepEqual(author.errors, [])
      results.push({ viewport: name, revision, reads: observer.reads, passed: true,
        limits: 'Real admin; controlled HTTP/WS boundaries. No native or upstream provider verification.' })
    } catch (error) {
      await capture(menu, 'failure').catch(() => {})
      for (const [view, opened] of Object.entries({ menu: observer, detail, list, author })) {
        await capture(opened.page, `failure-${view}`).catch(() => {})
        await writeFile(resolve(output, `${revision}-${name}-failure-${view}.json`), JSON.stringify({
          url: opened.page.url(), body: await opened.page.locator('body').innerText().catch(() => ''),
          reads: opened.reads, errors: opened.errors, consoleErrors: opened.consoleErrors,
        }, null, 2))
      }
      throw error
    } finally { await observer.close(); await detail.close(); await list.close(); await author.close() }
  }
  await writeFile(resolve(output, `${revision}-results.json`), JSON.stringify(results, null, 2))
} finally { await browser.close(); await stopProcess(admin) }
