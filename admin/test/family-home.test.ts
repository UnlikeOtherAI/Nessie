import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { BoardTaskRecord, SupervisedConversation } from '@nessie/schemas'

import { shownAgentName } from '../src/components/shared/assistant-name'
import type { AgentRecord, ThreadMessageRecord } from '../src/lib/api-client'
import type { FamilyChat } from '../src/family/chat/chat-list'
import {
  childChatLine, childHelperDoors, firstNameOf, helperRepliesToShow, homeLayout, homeRowLimit, itemsInPlace, jobRows,
  jobsOf, newestHelperReply, partOfDay, toDoPicks, type HelperReply,
} from '../src/family/home/home-model'
import { familyHomeSurfaces } from '../src/family/home/surfaces'
import type { ListItem } from '../src/family/lists/list-model'
import { familyAddressOf } from '../src/navigation/family-addresses'
import { familyChildChatPath, familyConversationPath } from '../src/navigation/family-paths'

/**
 * Family Home, its pure parts: who sees which card, the helpers' replies, the
 * To do picks and a child's line, and the work addresses the section gate
 * sends to a family's own screens.
 */

const NOW = new Date(2026, 10, 18, 15, 0)
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
const daysAgo = (days: number) => minutesAgo(days * 24 * 60)

test('a grown-up, a child and a young child each get their own Home', () => {
  const parent = homeLayout({ parent: true, supervised: false })
  assert.deepEqual(parent.top, ['ask', 'forYou'])
  assert.deepEqual(parent.left, ['today', 'children'])
  assert.deepEqual(parent.right, ['shopping', 'toDo', 'helperReplies'])
  // Another grown-up: the parent's Home without the children.
  assert.deepEqual(homeLayout({ parent: false, supervised: false }).left, ['today'])
  assert.deepEqual(homeLayout({ parent: false, supervised: false }).right, parent.right)
  // A child: their helpers first, then their jobs and day; nothing about other people's chats.
  for (const viewer of [{ parent: false, supervised: true }, { parent: true, supervised: true }]) {
    const child = homeLayout(viewer)
    assert.deepEqual(child.top, ['childHelpers'])
    assert.deepEqual(child.left, ['jobs', 'today'])
    assert.deepEqual(child.right, ['forYou', 'addShopping'])
    const all = [...child.top, ...child.left, ...child.right]
    for (const card of ['children', 'helperReplies', 'ask'] as const) assert.equal(all.includes(card), false, card)
  }
  // A young child: three cards, and nothing that needs reading a list of other things.
  const young = homeLayout({ parent: false, presentation: 'young', supervised: true })
  assert.deepEqual([...young.top, ...young.left, ...young.right], ['childHelpers', 'jobs', 'today'])
  // An older child is drawn as a grown-up who is no parent.
  assert.deepEqual(homeLayout({ parent: false, presentation: 'grown-up', supervised: true }).top, ['ask', 'forYou'])
  // Fewer and larger rows, the younger the reader.
  assert.deepEqual((['grown-up', 'child', 'young'] as const).map(homeRowLimit), [5, 4, 3])
})

test('the greeting follows the hour and the first name', () => {
  assert.equal(partOfDay(new Date(2026, 0, 1, 5)), 'morning')
  assert.equal(partOfDay(new Date(2026, 0, 1, 11, 59)), 'morning')
  assert.equal(partOfDay(new Date(2026, 0, 1, 12)), 'afternoon')
  assert.equal(partOfDay(new Date(2026, 0, 1, 17, 59)), 'afternoon')
  assert.equal(partOfDay(new Date(2026, 0, 1, 18)), 'evening')
  assert.equal(partOfDay(new Date(2026, 0, 1, 2)), 'evening')
  assert.equal(firstNameOf('  Sarah   Carter '), 'Sarah')
  assert.equal(firstNameOf(''), null)
  assert.equal(firstNameOf(null), null)
})

const message = (overrides: Partial<ThreadMessageRecord>): ThreadMessageRecord => ({
  id: crypto.randomUUID(), role: 'assistant', content: 'Hello', createdAt: minutesAgo(5), agentId: 'basil',
  userId: null, deletedAt: null, restricted: false, rootMessageId: null, attachmentCount: 0,
  ...overrides,
} as ThreadMessageRecord)

test('a helper\'s newest reply is its last top-level line from the last seven days', () => {
  const helperIds = new Set(['basil'])
  const messages = [
    message({ content: 'Older plan', createdAt: minutesAgo(90) }),
    message({ content: '**Ordered** the weekly shop\nArrives Thursday', createdAt: minutesAgo(30) }),
    message({ role: 'user', agentId: null, userId: 'sarah', content: 'Thanks!', createdAt: minutesAgo(20) }),
    message({ content: 'A reply in a thread', createdAt: minutesAgo(10), rootMessageId: 'root' }),
    message({ content: 'Not mine', agentId: 'clip', createdAt: minutesAgo(5) }),
  ]
  const reply = newestHelperReply({ channelId: 'c', helperIds, messages, now: NOW })
  assert.equal(reply?.text, 'Ordered the weekly shop')
  assert.equal(reply?.agentId, 'basil')
  // Deleted, withheld, file-only and system rows are passed over.
  const hidden = [
    message({ content: 'Kept', createdAt: minutesAgo(60) }),
    message({ content: 'Deleted', deletedAt: minutesAgo(1), createdAt: minutesAgo(3) }),
    message({ content: 'Withheld', restricted: true, createdAt: minutesAgo(2) }),
    message({ content: '', attachmentCount: 1, createdAt: minutesAgo(1) }),
    message({ role: 'system', content: 'Run note', createdAt: minutesAgo(1) }),
  ]
  assert.equal(newestHelperReply({ channelId: 'c', helperIds, messages: hidden, now: NOW })?.text, 'Kept')
  // Nothing in a week: no reply.
  assert.equal(newestHelperReply({ channelId: 'c', helperIds, messages: [message({ createdAt: daysAgo(8) })], now: NOW }), null)
})

test('the helpers card shows one reply per chat, newest first, at most three', () => {
  const reply = (channelId: string, minutes: number): HelperReply =>
    ({ agentId: 'a', at: minutesAgo(minutes), channelId, messageId: channelId, text: channelId })
  assert.deepEqual(helperRepliesToShow([reply('a', 30), null, reply('b', 5), reply('c', 60), reply('d', 10)])
    .map((entry) => entry.channelId), ['b', 'd', 'a'])
  assert.deepEqual(helperRepliesToShow([null, null]), [])
})

const task = (id: string, overrides: Partial<BoardTaskRecord> = {}): BoardTaskRecord => ({
  id, title: id, dueDate: null, assigneeUserId: null, position: null,
  createdAt: minutesAgo(100), updatedAt: minutesAgo(1),
  ...overrides,
} as BoardTaskRecord)
const item = (id: string, overrides: Partial<BoardTaskRecord> = {}, state: ListItem['state'] = 'open'): ListItem =>
  ({ state, task: task(id, overrides) })

test('To do on Home: mine and nobody\'s, overdue and today\'s first, at most five', () => {
  const open = [
    item('later', { dueDate: new Date(2026, 10, 25).toISOString() }),
    item('someone-elses', { assigneeUserId: 'tom' }),
    item('no-day'),
    item('today', { dueDate: new Date(2026, 10, 18).toISOString() }),
    item('mine-overdue', { assigneeUserId: 'sarah', dueDate: new Date(2026, 10, 16).toISOString() }),
    item('earlier-today', { dueDate: new Date(2026, 10, 18, 9).toISOString() }),
    item('later-today', { dueDate: new Date(2026, 10, 18, 19).toISOString() }),
    item('extra'),
  ]
  assert.deepEqual(toDoPicks(open, 'sarah', NOW).map((entry) => entry.task.id),
    ['mine-overdue', 'earlier-today', 'today', 'later-today', 'later'])
})

test('Your jobs counts today: what is given to the reader and open, and what of theirs was ticked today', () => {
  const today = new Date(2026, 10, 18, 8).toISOString()
  const yesterday = new Date(2026, 10, 17, 20).toISOString()
  const open = [
    item('teeth', { assigneeUserId: 'tom' }),
    item('bins', { assigneeUserId: 'sarah' }),
    item('nobodys'),
    item('homework', { assigneeUserId: 'tom', dueDate: new Date(2026, 10, 17).toISOString() }),
  ]
  const ticked = [
    item('bed', { assigneeUserId: 'tom', updatedAt: today }, 'ticked'),
    item('old', { assigneeUserId: 'tom', updatedAt: yesterday }, 'ticked'),
    item('hers', { assigneeUserId: 'sarah', updatedAt: today }, 'ticked'),
  ]
  assert.deepEqual(jobsOf(open, ticked, 'tom', NOW), { done: 1, total: 3 })
  assert.deepEqual(jobsOf(open, ticked, 'nobody', NOW), { done: 0, total: 0 })
  // The rows: the reader's open jobs, the overdue one first, at most the limit.
  assert.deepEqual(jobRows(open, ticked, new Set(), 'tom', NOW, 4).map((entry) => entry.task.id), ['homework', 'teeth'])
  assert.deepEqual(jobRows(open, ticked, new Set(), 'tom', NOW, 1).map((entry) => entry.task.id), ['homework'])
  // One ticked here stays on the card until Home opens again.
  assert.equal(jobRows(open, ticked, new Set(['bed']), 'tom', NOW, 4).some((entry) => entry.task.id === 'bed'), true)
})

test('a ticked item keeps its place on Home until Home opens again', () => {
  const open = [item('milk', { position: 0 }), item('bread', { position: 2 })]
  const ticked = [item('eggs', { position: 1 }, 'ticked'), item('old', { position: 3 }, 'ticked')]
  assert.deepEqual(itemsInPlace(open, ticked, new Set(['eggs'])).map((entry) => entry.task.id), ['milk', 'eggs', 'bread'])
  assert.deepEqual(itemsInPlace(open, ticked, new Set()).map((entry) => entry.task.id), ['milk', 'bread'])
})

const conversation = (
  lastMessageAt: string,
  agents: { name: string; personalAssistant?: boolean }[],
): SupervisedConversation => ({
  threadId: crypto.randomUUID(), channelId: crypto.randomUUID(), title: null, roomLabel: 'r', kind: 'agent',
  agents: agents.map((agent) => ({ id: crypto.randomUUID(), personalAssistant: false, ...agent })),
  readableFrom: daysAgo(30), lastMessageAt, unchecked: false,
})

test('a child\'s line counts today\'s chats and names the newest one\'s helpers', () => {
  assert.equal(childChatLine([], NOW), null)
  const line = childChatLine([
    conversation(minutesAgo(200), [{ name: 'Lingo' }]),
    conversation(minutesAgo(30), [{ name: 'Digit' }]),
    conversation(daysAgo(2), [{ name: 'Coach' }]),
  ], NOW)
  assert.equal(line?.today, 2)
  assert.deepEqual(line?.lastWith.map((agent) => agent.name), ['Digit'])
  assert.equal(childChatLine([conversation(daysAgo(3), [{ name: 'Coach' }])], NOW)?.today, 0)
})

test('a family names every assistant Nessie; a work team keeps the stored name', () => {
  assert.equal(shownAgentName({ name: 'Personal Assistant', personalAssistant: true }, 'Nessie'), 'Nessie')
  assert.equal(shownAgentName({ name: 'Personal Assistant', agentKind: 'personal_assistant' }, 'Nessie'), 'Nessie')
  assert.equal(shownAgentName({ name: 'Digit', personalAssistant: false }, 'Nessie'), 'Digit')
  assert.equal(shownAgentName({ name: 'Jarvis', personalAssistant: true }, null), 'Jarvis')
})

const agent = (id: string, overrides: Partial<AgentRecord> = {}): AgentRecord =>
  ({ id, name: id, ...overrides } as AgentRecord)
const chat = (
  channelId: string, kind: FamilyChat['kind'], helpers: AgentRecord[], personalAssistant = false,
): FamilyChat => ({
  channel: { id: channelId } as FamilyChat['channel'], helpers, kind, lastActivityAt: NOW.toISOString(),
  people: [], personalAssistant, unreadCount: 0,
})

test('a child opens a helper through a chat they have, or one the server starts; never a button that fails', () => {
  const digit = agent('digit')
  const lingo = agent('lingo')
  const own = agent('own', { dmAddressable: true })
  const atom = agent('atom', { memberConversations: true })
  const doors = childHelperDoors(
    [{ agent: digit, recruitKey: 'digit' }, { agent: lingo, recruitKey: 'lingo' }, { agent: own, recruitKey: null },
      { agent: atom, recruitKey: 'atom' }],
    [chat('with-digit', 'helper', [digit]), chat('family', 'family', [lingo]), chat('group', 'group', [lingo, digit])],
  )
  // Lingo was never opened to the family and Tom has no chat with it, so it is left out.
  assert.deepEqual(doors.map((door) => [door.helper.agent.id, door.channelId]),
    [['digit', 'with-digit'], ['own', null], ['atom', null]])
})

test('work addresses a family meets open the family\'s own screens', () => {
  const at = (pathname: string, search = '') => familyAddressOf({ pathname, search })
  // An alert to a parent about a child's conversation.
  assert.equal(at('/admin/people/u-1/conversations', '?conversation=t-1'), familyChildChatPath('u-1', 't-1'))
  assert.equal(at('/admin/people/u-1/conversations'), '/family/parents/children/u-1')
  assert.equal(at('/admin/people'), '/family/parents/people')
  // A payment alert: the family's plan.
  assert.equal(at('/admin/billing'), '/family/parents/plan')
  // A connection alert and the consent return: Me.
  assert.equal(at('/settings/accounts', '?tab=mail'), '/family/me')
  assert.equal(at('/settings/accounts', '?connected=google'), '/family/me')
  assert.equal(at('/settings/profile'), '/family/me')
  // A message, a mention, a push: the chat, keeping the message to open at.
  assert.equal(at('/channels/c-1'), familyConversationPath('c-1'))
  assert.equal(at('/channels/c-1', '?messageId=m-1'), `${familyConversationPath('c-1')}?messageId=m-1`)
  assert.equal(at('/channels/c-1/threads/t-1/replies/r-1', '?messageId=m-1'),
    '/family/chat/c-1/threads/t-1/replies/r-1?messageId=m-1')
  assert.equal(at('/channels'), '/family/chat')
  // A board's ticket, a published document, an agent.
  assert.equal(at('/projects/p-1/board', '?task=x'), '/family/lists')
  assert.equal(at('/projects/p-1/docs', '?pageId=n-1'), '/family/notes/n-1')
  assert.equal(at('/knowledge-base/shared-with-me'), '/family/notes')
  assert.equal(at('/agents/a-1'), '/family/helpers')
  // Anything else is not a family screen: the gate sends it Home.
  for (const pathname of ['/admin/usage', '/dev', '/comms/tasks', '/channels/new', '/family/chat', '/settingsx']) {
    assert.equal(at(pathname), null, pathname)
  }
})

test('Home is one root screen, and its words exist in English and Czech alike', () => {
  assert.equal(familyHomeSurfaces.length, 1)
  assert.equal(familyHomeSurfaces[0]!.pattern.test('/family'), true)
  const keys = (value: unknown, prefix = ''): string[] => typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key)) : [prefix]
  const read = (locale: string) => JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/family-home.json`,
    import.meta.url), 'utf8')) as Record<string, unknown>
  const plural = /_(one|few|many|other)$/
  const english = new Set(keys(read('en-GB')).map((key) => key.replace(plural, '')))
  const czech = new Set(keys(read('cs')).map((key) => key.replace(plural, '')))
  assert.deepEqual([...czech].sort(), [...english].sort())
  // A family never reads work words on Home.
  const words = JSON.stringify(read('en-GB')).toLowerCase()
  for (const word of ['team', 'organisation', 'agent', 'channel', 'board', 'project', 'member', 'secret']) {
    assert.equal(new RegExp(`\\b${word}`).test(words), false, word)
  }
})
