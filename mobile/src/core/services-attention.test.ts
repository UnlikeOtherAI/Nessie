import assert from 'node:assert/strict'
import test from 'node:test'
import { answer, id, meOf, room } from './core-fixtures'
import type { MeResponse } from './contract'
import { stage, type Sent } from './service-fixtures'
import { ATTENTION_MS, AttentionWatch } from './services/attention'
import { PRESENCE_MS, PresenceKeeper } from './services/presence'
import { PushSurfaceReporter, SURFACE_MS, surfaceOf } from './services/push-surface'

const CHANNELS = '/api/v1/messaging/channels'
const SUMMARY = '/api/v1/messaging/alerts/summary'
const PRESENCE = '/api/v1/identity/presence'
const SURFACE = '/api/v1/identity/push-surfaces/heartbeat'

const channel = (value: number, unreadCount: number) =>
  ({ id: id(value), unreadCount, defaultThreadId: id(100 + value) })
const focused = (): MeResponse => {
  const me = meOf()
  return { ...me, user: { ...me.user, preferences: { ...me.user.preferences, focusModeEnabled: true } } } as MeResponse
}

const counting = async (me?: MeResponse) => {
  const set = await stage(me ? { me } : {})
  set.answers[CHANNELS] = () => answer([channel(1, 2), channel(2, 3)])
  set.answers[SUMMARY] = () => answer({ assignedWork: { total: 4 }, knowledge: { total: 1 }, unreadCount: 7 })
  const icon: number[] = []
  const watch = new AttentionWatch({ front: set.front, report: set.report, icon: total => { icon.push(total) } })
  watch.attach(set)
  const badges = () => {
    const { channels, projects, knowledge } = set.chrome.getState().attentionBadges
    return [channels, projects, knowledge]
  }
  return { ...set, badges, icon, watch }
}

test('the tabs and the icon say what the server counts', async () => {
  const { badges, chrome, context, icon, messages, rest, watch } = await counting()
  watch.service.start(context)
  // The number of the last run stays until there is a true one.
  assert.deepEqual(icon, [])
  await rest()
  assert.deepEqual(badges(), [5, 4, 1])
  assert.deepEqual(icon, [10])
  assert.equal(chrome.getState().unreadAlerts, 7)
  assert.deepEqual(messages(), [])
})

test('focus mode shows no numbers, and they are back without asking again when it ends', async () => {
  const { badges, context, icon, learn, rest, sent, watch } = await counting(focused())
  watch.service.start(context)
  await rest()
  assert.deepEqual(badges(), [0, 0, 0])
  assert.equal(icon.at(-1), 0)
  const asked = sent.length
  learn(meOf())
  assert.deepEqual(badges(), [5, 4, 1])
  assert.equal(icon.at(-1), 10)
  assert.equal(sent.length, asked)
})

/** A person in a family, as `GET /api/auth/me` says it: the team's interface, and for a child their age band. */
const inFamily = (context: Record<string, unknown> = {}): MeResponse =>
  ({ ...meOf(), context: { ...meOf().context, teamInterface: 'family', ...context } }) as MeResponse

test('a family’s Home and Chat tabs count its unread alerts and the unread of its chats', async () => {
  const { answers, badges, chrome, context, rest, watch } = await counting(inFamily())
  // A room the person is in and a direct message are chats. A room they are not in, and one that
  // belongs to a dashboard, are not (`isChat` on the web).
  answers[CHANNELS] = () => answer([
    { ...channel(1, 2), type: 'standard', viewerIsMember: true },
    { ...channel(2, 3), type: 'dm' },
    { ...channel(3, 5), type: 'standard', viewerIsMember: false },
    { ...channel(4, 7), type: 'standard', viewerIsMember: true, dashboardId: id(900) },
  ])
  watch.service.start(context)
  await rest()
  assert.equal(chrome.getState().attentionBadges['family-home'], 7)
  assert.equal(chrome.getState().attentionBadges['family-chat'], 5)
  // The work’s numbers are read as before.
  assert.deepEqual(badges(), [17, 4, 1])
})

test('a young child’s Home has no For you, so it carries no number', async () => {
  const { chrome, context, rest, watch } = await counting(inFamily({ supervised: true, ageBand: '6-7' }))
  watch.service.start(context)
  await rest()
  assert.equal(chrome.getState().attentionBadges['family-home'], 0)
})

test('focus mode hides the work’s numbers and leaves a family’s own, as its web frame does', async () => {
  const me = inFamily()
  const focused: MeResponse = {
    ...me, user: { ...me.user, preferences: { ...me.user.preferences, focusModeEnabled: true } },
  } as MeResponse
  const { chrome, context, rest, watch } = await counting(focused)
  watch.service.start(context)
  await rest()
  const { channels, 'family-home': home } = chrome.getState().attentionBadges
  assert.deepEqual([channels, home], [0, 7])
})

test('opening another screen counts again, and so does time', async () => {
  const { answers, badges, context, navigation, pass, rest, watch } = await counting()
  watch.service.start(context)
  await rest()
  answers[CHANNELS] = () => answer([channel(1, 0), channel(2, 3)])
  navigation.open(room(1))
  await rest()
  assert.deepEqual(badges(), [3, 4, 1])
  answers[CHANNELS] = () => answer([])
  await pass(ATTENTION_MS)
  assert.deepEqual(badges(), [0, 4, 1])
})

test('a push wrote its own number on the icon, so every reading writes the true one', async () => {
  const { context, foreground, icon, rest, watch } = await counting()
  watch.service.start(context)
  await rest()
  await foreground(false)
  await foreground(true)
  assert.deepEqual(icon, [10, 10])
})

test('the icon is empty once nobody is signed in', async () => {
  const { context, icon, rest, store, watch } = await counting()
  const stop = watch.service.start(context)
  await rest()
  stop()
  assert.equal(icon.at(-1), 0)
  icon.push(7)
  store.refuse('ACCESS_DENIED')
  assert.equal(icon.at(-1), 0)
})

const here = async () => {
  const set = await stage()
  let entry: Record<string, unknown> = { userId: 'ada', manualState: null, statusEmoji: null }
  set.answers[`${PRESENCE}/heartbeat`] = () => answer({ ok: true })
  set.answers[PRESENCE] = () => answer({ users: [{ userId: 'bob', statusEmoji: '🏝️' }, entry] })
  const keeper = new PresenceKeeper({ front: set.front, report: set.report })
  keeper.attach(set)
  const account = () => {
    const { presence, statusEmoji } = set.chrome.getState().nativeAccount
    return [presence, statusEmoji]
  }
  const beats = () => set.sent.filter(({ method }) => method === 'POST').map(({ body }) => body)
  return { ...set, account, beats, keeper, says: (next: Record<string, unknown>) => { entry = { ...entry, ...next } } }
}

test('the others hear that a person is here while the app is in front, and once that they left', async () => {
  const { account, beats, context, foreground, keeper, messages, pass, rest } = await here()
  keeper.service.start(context)
  await rest()
  assert.deepEqual(account(), ['online', null])
  await pass(PRESENCE_MS)
  assert.deepEqual(beats(), [{ active: true }, { active: true }])
  await foreground(false)
  await pass(PRESENCE_MS * 4)
  assert.deepEqual(beats().slice(2), [{ active: false }])
  assert.deepEqual(messages(), [])
})

test('a status chosen in Settings shows as soon as the person leaves the page', async () => {
  const { account, context, keeper, navigation, rest, says } = await here()
  keeper.service.start(context)
  await rest()
  navigation.open('/settings/status')
  says({ manualState: 'away', statusEmoji: '🍜' })
  await rest()
  assert.deepEqual(account(), ['online', null])
  navigation.back()
  await rest()
  assert.deepEqual(account(), ['away', '🍜'])
})

test('without a connection the person is offline and keeps their status', async () => {
  const { account, answers, context, keeper, messages, pass, rest, says } = await here()
  says({ statusEmoji: '🍜' })
  keeper.service.start(context)
  await rest()
  answers[`${PRESENCE}/heartbeat`] = () => Promise.reject(new TypeError('Network request failed'))
  await pass(PRESENCE_MS)
  assert.deepEqual(account(), ['offline', '🍜'])
  assert.deepEqual(messages(), ['Network request failed'])
})

const [C, T, M] = [id(1), id(2), id(3)]
const feed = (): string => T

test('an address says which of the things a push is about is on screen', () => {
  const conversation = { kind: 'channel', channelId: C, threadId: T, rootMessageId: null }
  const cases: [string, unknown][] = [
    [`/channels/${C}`, conversation],
    [`/channels/${C}?tab=messages`, conversation],
    [`/channels/${C}?tab=files`, null],
    [`/channels/${C}/info`, null],
    [`/channels/${C}/threads/${T}`, conversation],
    [`/channels/${C}/threads/${T}/replies/${M}`, { ...conversation, rootMessageId: M }],
    ['/channels', null],
    ['/channels/inbox/threads', null],
    [`/projects/${C}/board`, { kind: 'project_board', projectId: C }],
    [`/projects/${C}`, null],
    [`/knowledge-base/spaces/${C}`, { kind: 'knowledge_space', spaceId: C }],
    [`/knowledge-base/spaces/${C}/items/${M}`, { kind: 'knowledge_space', spaceId: C }],
    ['/knowledge-base', null],
    ['/admin/automations', { kind: 'triggers' }],
    ['/admin/automations?tab=triggers', { kind: 'triggers' }],
    ['/admin/automations?tab=workflows', null],
    ['/admin/usage', { kind: 'ops_usage' }],
    ['/admin/agents', null],
  ]
  for (const [address, expected] of cases) assert.deepEqual(surfaceOf(address, feed), expected, address)
  assert.equal(surfaceOf(`/channels/${C}`, () => null), null)
})

type Said = { clientId: string; sequence: string; surface: { threadId?: string } | null }

const reporting = async () => {
  const set = await counting()
  set.answers[SURFACE] = () => answer({ ok: true })
  const reporter = new PushSurfaceReporter({
    front: set.front, report: set.report, clientId: id(9), feeds: set.watch,
  })
  reporter.attach(set)
  const said = () => set.sent.filter(({ path }: Sent) => path === SURFACE).map(({ body }) => body as Said)
  return { ...set, reporter, said }
}

test('the server hears which conversation is open, and that nobody reads it any more', async () => {
  const { context, foreground, navigation, reporter, rest, said, watch } = await reporting()
  navigation.open(room(1))
  reporter.service.start(context)
  await rest()
  assert.equal(said().at(-1)?.surface, null)
  watch.service.start(context)
  await rest()
  assert.equal(said().at(-1)?.surface?.threadId, id(101))
  navigation.open(room(2))
  await rest()
  assert.equal(said().at(-1)?.surface?.threadId, id(102))
  await foreground(false)
  assert.equal(said().at(-1)?.surface, null)
  assert.equal(said().length, 4)
})

test('each report outranks the one before it, though the clock stood still', async () => {
  const { context, navigation, pass, reporter, rest, said } = await reporting()
  reporter.service.start(context)
  await rest()
  navigation.open('/admin/usage')
  await rest()
  await pass(SURFACE_MS)
  const order = said().map(({ sequence }) => Number(sequence))
  assert.equal(order.length, 3)
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.equal(new Set(order).size, 3)
  assert.ok(said().every(({ clientId }) => clientId === id(9)))
})
