import assert from 'node:assert/strict'
import test from 'node:test'
import {
  conversationDisplayTitle, conversationListPath, conversationMatches, ConversationPages, conversationRow,
  ongoingShowMore, ongoingWindow, splitConversations,
} from './agent-conversations'
import { refreshesConversations } from './conversation-activity'
import { chatText } from './strings'
import { readDirectory, roomAgent, type ChatRecord, type Directory } from './workspace-data'

const channel = { id: 'room', type: 'dm', viewerIsMember: true }
const agent = { id: 'agent', channelIds: ['room'] }
const directory: Directory = {
  me: { user: { id: 'viewer' } }, channels: [], assistant: {}, agents: [agent], people: [],
}
const source = { kind: 'schedule' }
const row = (id: string) => ({ id, channel, agentId: agent.id, source })
const page = (data: ChatRecord[], nextCursor = '') => ({ data, meta: { hasMore: Boolean(nextCursor), nextCursor } })
const rows = Array.from({ length: 15 }, (_, i) => row(String(i + 1)))

test('full directory and PA read resolve one agent even if the same system agent appears twice', async () => {
  const scope = { userId: 'viewer', teamId: 'selected', organizationId: 'org' }
  const personal = { ...channel, teamId: 'hidden', systemChannelType: 'personal_assistant' }
  const assistant = { channel: personal, agent: { ...agent, agentKind: 'personal_assistant' } }
  const paths: string[] = []
  const result = await readDirectory({ ...scope, get: async path => {
    paths.push(path)
    if (path === '/api/auth/me') return { ...directory.me, context: scope }
    if (path === '/api/v1/messaging/personal-assistant') return assistant
    if (path === '/api/v1/agents?scope=all') return [agent]
    return []
  } }, 'wrong scope')
  assert.ok(paths.includes('/api/v1/agents?scope=all'))
  assert.ok(paths.includes('/api/v1/messaging/personal-assistant'))
  assert.equal(result.agents.length, 1)
  assert.deepEqual(result.channels, [personal])
  assert.equal(roomAgent(result, personal), assistant.agent)
  assert.equal(roomAgent(result, { ...personal, type: 'standard' }), undefined)
  assert.equal(roomAgent(result, { ...personal, isGroupDm: true }), undefined)
  assert.equal(roomAgent({ ...result, agents: [{ ...agent, id: 'second' }] }, personal), undefined)
  const global = { id: 'global', homeChannelId: 'room', systemManaged: true }
  assert.equal(roomAgent({ ...directory, agents: [global] },
    { ...channel, systemChannelType: 'system_agent', teamId: 'hidden' }), global)
})

test('groups, people, inactive or ambiguous agent rooms never acquire DM actions', () => {
  for (const change of [
    { type: 'standard' }, { isGroupDm: true }, { viewerIsMember: false }, { dmUserId: 'person' },
    { members: [{ userId: 'viewer' }, { userId: 'other' }] }, { archivedAt: 'then' },
    { dashboardId: 'dashboard' }, { systemChannelType: 'client_channel' }, { systemChannelType: 'external_agent' },
  ]) assert.equal(roomAgent(directory, { ...channel, ...change }), undefined)
  assert.equal(roomAgent({ ...directory, agents: [agent, { ...agent, id: 'two' }] }, channel), undefined)
  assert.equal(roomAgent({ ...directory, agents: [agent, agent] }, channel), agent)
})

test('source names and defaults translate, authored text and unknown source labels survive', () => {
  const cs = { language: 'cs' }
  for (const [kind, title, icon] of [
    ['event', 'Event updates', 'zap'], ['schedule', 'Scheduled updates', 'calendarClock'],
    ['project', 'Project work', 'checklist'], ['workflow', 'Workflow updates', 'automations'],
    ['crm_watches', 'Watched records', 'eye'], ['newsletter_subscribers', 'Newsletter subscribers', 'newsletter'],
    ['manual', 'Manual trigger', 'play'],
  ]) {
    const item = { source: { kind }, title: 'fallback', titleFrom: 'sourceLabel' }
    assert.equal(conversationDisplayTitle(item, cs), chatText(cs, title))
    const view = conversationRow(item, cs)
    assert.equal(view.sourceIcon, icon)
    assert.equal(view.sourceLabel, chatText(cs, title))
  }
  const authored = { title: 'New conversation', source }
  assert.equal(conversationDisplayTitle(authored, cs), authored.title)
  assert.equal(conversationDisplayTitle({ ...authored, titleFrom: 'projectName' }, cs), authored.title)
  assert.equal(conversationDisplayTitle({ ...authored, titleIsDefault: true }, cs), chatText(cs, authored.title))
  assert.equal(conversationDisplayTitle({ title: 'Custom', source: { kind: 'future' },
    titleFrom: 'sourceLabel', titleIsDefault: true }, cs), 'Custom')
  const running = conversationRow({ ...authored, activeRun: { progressLine: 'Working' }, unreadCount: 8 }, cs)
  assert.equal(running.runningLabel, chatText(cs, 'Running'))
  assert.equal(running.preview, 'Working')
  assert.equal(running.unreadLabel, chatText(cs, '%lld unread', 8))
  const failed = conversationRow({ lastRunOutcome: 'failed' }, cs)
  assert.equal(failed.failedLabel, chatText(cs, 'Failed'))
  assert.equal(failed.sourceIcon, undefined)
  assert.equal(failed.sourceLabel, undefined)
  assert.equal(conversationMatches(row('1'), agent.id, channel.id, '1'), true)
  assert.equal(conversationMatches(row('1'), agent.id, 'other', '1'), false)
  assert.equal(conversationMatches(row('1'), 'other', channel.id, '1'), false)
  assert.equal(conversationMatches(row('1'), agent.id, channel.id, 'other'), false)
})

test('the first five expand through the selection and show more only fetches after the loaded rows', () => {
  for (const length of [0, 4, 5, 6, 15]) {
    const window = ongoingWindow(rows.slice(0, length), undefined, false, '')
    assert.equal(window.rows.length, Math.min(5, length))
    assert.equal(window.hasMore, length > 5)
  }
  assert.equal(ongoingWindow(rows, '8', false, '').rows.length, 8)
  assert.equal(ongoingWindow(rows, '15', false, 'next').hasMore, true)
  assert.equal(ongoingWindow(rows, '15', false, '').hasMore, false)
  assert.equal(ongoingWindow(rows, '2', true, '').rows.length, 15)
  assert.deepEqual(ongoingShowMore(15, 8, false, 'next'), { expanded: true, fetchNextPage: false })
  assert.equal(ongoingShowMore(15, 15, false, 'next').fetchNextPage, true)
  assert.equal(ongoingShowMore(15, 15, true, '').fetchNextPage, false)
})

test('search and room travel on both reads and stale servers cannot page an all-ordinary Ongoing list', async () => {
  const base = '/api/v1/agents/agent/conversations?channelId=room'
  const q = '&q=' + encodeURIComponent('čaj & káva')
  assert.equal(conversationListPath('agent', 'room', ' čaj & káva ', true), base + '&bound=only&limit=15' + q)
  assert.equal(conversationListPath('agent', 'room', ' čaj & káva ', false), base + '&bound=exclude' + q)
  const ongoing = new ConversationPages(async () => page([{ id: '1' }, { id: '2', source: null }], 'discard'),
    'agent', 'room', '', true)
  await ongoing.refresh()
  assert.deepEqual(ongoing.snapshot().rows, [])
  assert.equal(ongoing.snapshot().cursor, '')
})

test('each list retries independently and neither a pending nor a failed read can report empty', async () => {
  let reject = true
  const ongoing = new ConversationPages(async () => {
    if (reject) throw new Error()
    return page([])
  }, 'agent', 'room', '', true)
  const chats = new ConversationPages(async () => page([]), 'agent', 'room', '', false)
  const view = () => splitConversations(ongoing.snapshot(), chats.snapshot(), undefined, false)
  await chats.refresh()
  assert.equal(view().empty, false)
  await ongoing.refresh()
  assert.equal(view().empty, false)
  assert.equal(ongoing.snapshot().failed, 'refresh')
  reject = false
  await ongoing.retry()
  assert.equal(view().empty, true)
})

test('deduplication includes folded rows, later pages and fresh cursors after live refresh', async () => {
  const paths: string[] = []
  let generation = 'first'
  let offline = true
  const ongoing = new ConversationPages(async path => {
    paths.push(path)
    if (!path.includes('&cursor=')) return page(rows, generation + '+/=')
    if (offline) throw new Error()
    return page([row('15'), row(generation)])
  }, 'agent', 'room', 'filter', true)
  const chats = new ConversationPages(async () => page([{ id: '9' }, { id: 'only' }]), 'agent', 'room', '', false)
  await Promise.all([ongoing.refresh(), chats.refresh()])
  const view = splitConversations(ongoing.snapshot(), chats.snapshot(), undefined, false)
  assert.equal(view.showChats, true)
  assert.deepEqual(view.chats, [{ id: 'only' }])
  await ongoing.more()
  assert.equal(ongoing.snapshot().failed, 'more')
  assert.equal(ongoing.snapshot().rows.length, 15)
  offline = false
  await ongoing.retry()
  assert.equal(ongoing.snapshot().rows.length, 16)
  generation = 'replacement'
  await ongoing.refresh()
  assert.ok(paths.at(-1)?.endsWith('&q=filter&cursor=replacement%2B%2F%3D'))
  assert.equal(ongoing.snapshot().rows.at(-1)?.id, 'replacement')
  offline = true
  await ongoing.refresh()
  assert.equal(ongoing.snapshot().rows.length, 16)
  assert.equal(ongoing.snapshot().failed, 'refresh')
})

test('a superseded or suspended request cannot put its rows back on screen', async () => {
  const replies: Array<(value: unknown) => void> = []
  const chats = new ConversationPages(() => new Promise(resolve => replies.push(resolve)), 'agent', 'room', '', false)
  const old = chats.refresh()
  const newer = chats.refresh()
  replies[1](page([row('fresh')]))
  await newer
  replies[0](page([row('old')]))
  await old
  const late = chats.refresh()
  chats.suspend()
  replies[2](page([]))
  await late
  assert.equal(chats.snapshot().rows[0].id, 'fresh')
})

test('ordinary client activity, disclosure, reconnect and gap invalidate the open DM', () => {
  const refresh = (name: string, data: ChatRecord) => refreshesConversations(name, { data }, 'room', 'agent')
  for (const name of ['message.new', 'message.reply', 'message.reply.meta', 'message.updated',
    'message.deleted', 'message.disclosure.changed', 'thread.read', 'channel.read', 'stream.done', 'stream.error']) {
    assert.equal(refresh(name, { threadId: '1' }), true)
    assert.equal(refresh(name, { channelId: 'other', threadId: '1' }), false)
  }
  assert.equal(refresh('conversation.updated', { agentId: 'agent', channelId: 'room' }), true)
  assert.equal(refresh('conversation.updated', { agentId: 'other', channelId: 'room' }), false)
  for (const name of ['connected', 'realtime.gap']) assert.equal(refresh(name, {}), true)
  assert.equal(refresh('unrelated', { channelId: 'room' }), false)
})

test('a definitive denial clears previews and cursors while an outage preserves the previous page', async () => {
  let code = ''
  const list = new ConversationPages(async () => {
    if (code) throw Object.assign(new Error(), { code })
    return page([row('1')], 'next')
  }, 'agent', 'room', '', true)
  await list.refresh()
  code = 'HTTP_503'
  await list.refresh()
  assert.equal(list.snapshot().cursor, 'next')
  assert.equal(list.snapshot().rows.length, 1)
  code = 'HTTP_404'
  await list.more()
  assert.deepEqual(list.snapshot(), { rows: [], depth: 0, cursor: '', failed: 'refresh' })
  code = ''
  await list.retry()
  assert.equal(list.snapshot().rows.length, 1)
})
