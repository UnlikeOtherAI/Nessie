import assert from 'node:assert/strict'
import test from 'node:test'
import { faults, id, meOf, room, sessionOf, settled } from './core-fixtures'
import { ScreenGrants } from './navigation/grants'
import { FoldStorage, NavigationStorage, parseSavedNavigation, type KeyValueStore } from './navigation/storage'

const setUp = (adminUrl = 'https://app.nessie.works/', browser: string | null = null, followsQuery = false) => {
  const admitted: Record<string, string>[] = []
  const retired: string[] = []
  const scopes: string[] = []
  const kept: string[] = []
  const { report, messages } = faults()
  const grants = new ScreenGrants({
    browser: () => browser,
    module: {
      admit: grant => { admitted.push(grant) },
      retire: owner => { retired.push(owner) },
      retireScope: generation => { scopes.push(generation) },
      keepReads: (origin, userId, teams) => {
        const named = teams.map(({ organizationId, teamId }) => `${organizationId}/${teamId}`)
        kept.push([origin, userId, ...named].join(' '))
      },
      followsQuery: () => followsQuery,
    },
    adminUrl, apiOrigin: 'https://api.nessie.works', teams: () => '[]', report,
  })
  return { grants, admitted, retired, scopes, kept, messages }
}

const ROOM = { key: 'visit-1', path: room(1) }
const INBOX = { key: 'visit-2', path: '/comms/inbox?view=all' }

test('each screen gets a session of its own, once', () => {
  const { grants, admitted, messages } = setUp()
  grants.admit(sessionOf(), [ROOM, INBOX])
  grants.admit(sessionOf(), [ROOM, INBOX])
  assert.deepEqual(messages(), [])
  assert.deepEqual(admitted.map(({ path }) => path), [ROOM.path, INBOX.path])
  assert.notEqual(grants.owner('visit-1'), grants.owner('visit-2'))
  assert.match(grants.owner('visit-1') ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(grants.visit(grants.owner('visit-2') ?? ''), 'visit-2')
  assert.equal(grants.visit('somebody-else'), null)
})

test('a renewed bearer reaches the same owner, so its screen reads nothing again', () => {
  const { grants, admitted, retired } = setUp()
  grants.admit(sessionOf(), [ROOM])
  const owner = grants.owner('visit-1')
  grants.admit(sessionOf({ token: 'bearer-2' }), [ROOM])
  assert.equal(grants.owner('visit-1'), owner)
  assert.deepEqual(admitted.map(({ token }) => token), ['bearer-1', 'bearer-2'])
  grants.release([ROOM])
  assert.deepEqual(retired, [])
})

test('a screen keeps its session until it is released', () => {
  const { grants, retired } = setUp()
  grants.admit(sessionOf(), [ROOM, INBOX])
  const owner = grants.owner('visit-1')
  grants.admit(sessionOf(), [INBOX])
  assert.equal(grants.owner('visit-1'), owner)
  grants.release([INBOX])
  assert.equal(grants.owner('visit-1'), null)
  assert.deepEqual(retired, [owner])
})

test('a screen at another address of its own takes a new session and gives the old one back', () => {
  const { grants, retired } = setUp()
  grants.admit(sessionOf(), [INBOX])
  const before = grants.owner('visit-2')
  const mine = { ...INBOX, path: '/comms/inbox?view=mine' }
  grants.admit(sessionOf(), [mine])
  assert.notEqual(grants.owner('visit-2'), before)
  // What the screen asked for in the same moment still counts, until its old session is given back.
  assert.equal(grants.visit(before ?? ''), 'visit-2')
  grants.release([mine])
  assert.deepEqual(retired, [before])
  assert.equal(grants.visit(before ?? ''), null)
  assert.equal(grants.visit(grants.owner('visit-2') ?? ''), 'visit-2')
})

test('where a session follows its screen, a ticket opened over a board keeps the session it opened with', () => {
  const { grants, admitted, retired } = setUp(undefined, null, true)
  const board = { key: 'visit-3', path: `/projects/${id(1)}/board` }
  const admin = { key: 'visit-4', path: '/admin/users' }
  grants.admit(sessionOf(), [board, admin])
  const owner = grants.owner('visit-3')
  const settings = grants.owner('visit-4')
  const ticket = [{ ...board, path: `${board.path}?task=${id(2)}` }, { ...admin, path: '/admin/users?tab=invites' }]
  grants.admit(sessionOf(), ticket)
  assert.equal(grants.owner('visit-3'), owner)
  assert.equal(admitted.at(2)?.path, ticket[0]?.path)
  assert.notEqual(grants.owner('visit-4'), settings)
  grants.release(ticket)
  assert.deepEqual(retired, [settings])
  // Another page of the same visit still takes a session of its own.
  grants.admit(sessionOf(), [{ ...board, path: `/projects/${id(1)}/backlog` }])
  assert.notEqual(grants.owner('visit-3'), owner)
})

test('another team ends every session of the one before it', () => {
  const { grants, scopes } = setUp()
  grants.admit(sessionOf(), [ROOM])
  const before = grants.owner('visit-1')
  grants.admit(sessionOf({ generation: 'g2' }), [ROOM])
  assert.deepEqual(scopes, ['g1'])
  assert.notEqual(grants.owner('visit-1'), before)
  grants.end()
  assert.deepEqual(scopes, ['g1', 'g2'])
  assert.equal(grants.owner('visit-1'), null)
})

test('the device is told whose reads it may hold before a screen reads, and again only when that changes', () => {
  const { grants, kept } = setUp()
  const API = 'https://api.nessie.works'
  grants.admit(sessionOf(), [])
  grants.admit(sessionOf({ token: 'bearer-2', me: meOf() }), [ROOM])
  assert.deepEqual(kept, [`${API} ada org-1/team-1`])
  // Another account on the same device: nothing the first one read may stay.
  grants.admit(sessionOf({ generation: 'g2', me: meOf({ user: 'bea', team: 'team-2' }) }), [ROOM])
  assert.equal(kept.at(-1), `${API} bea org-1/team-2`)
  grants.end()
  grants.end()
  assert.deepEqual(kept.slice(2), [`${API} `])
  // The same person again is asked for again: their reads were wiped meanwhile.
  grants.admit(sessionOf({ generation: 'g3' }), [ROOM])
  assert.equal(kept.at(-1), `${API} ada org-1/team-1`)
})

test('a session names its screen, its person and its team, and nothing that is not known', () => {
  const { grants, admitted } = setUp()
  grants.admit(sessionOf(), [ROOM])
  assert.deepEqual(admitted, [{
    owner: grants.owner('visit-1'), path: ROOM.path, generation: 'g1', token: 'bearer-1',
    userId: 'ada', teamId: 'team-1', organizationId: 'org-1', teams: '[]',
    adminOrigin: 'https://app.nessie.works',
    messageLinkEntry: 'https://app.nessie.works/login',
    teamGoogleReviewURL: 'https://app.nessie.works/settings/google?reviewChannel=team',
  }])
})

test('links out of the family app stay under its own folder', () => {
  const { grants, admitted } = setUp('https://family.nessie.works/app', id(7))
  grants.admit(sessionOf(), [ROOM])
  assert.equal(admitted[0]?.adminOrigin, 'https://family.nessie.works')
  assert.equal(admitted[0]?.messageLinkEntry, 'https://family.nessie.works/app/login')
  assert.equal(admitted[0]?.teamGoogleReviewURL,
    'https://family.nessie.works/app/settings/google?reviewChannel=team')
  assert.equal(admitted[0]?.nativeBrowserClientId, id(7))
})

test('a one-time intent address rides on its native grant without altering the screen path', () => {
  const { grants, admitted } = setUp()
  grants.admit(sessionOf(), [
    { key: 'security', path: '/settings/security', intent: '/settings/security?authorize=secret' },
    { key: 'agents', path: '/admin/agents' },
  ])
  assert.deepEqual(admitted.map(({ path, intent }) => [path, intent]), [
    ['/settings/security', '/settings/security?authorize=secret'],
    ['/admin/agents', undefined],
  ])
})

test('a session without a team is reported and never handed on', () => {
  const { grants, admitted, messages } = setUp()
  grants.admit(sessionOf({ me: meOf({ team: '' }) }), [ROOM])
  assert.deepEqual(admitted, [])
  assert.equal(messages().length, 1)
})

test('a message link reaches its screen as the message to show', () => {
  const { grants, admitted } = setUp()
  grants.admit(sessionOf(), [{ key: 'visit-1', path: `${room(1)}?message=${id(9)}` }])
  assert.equal(admitted[0]?.highlightMessageId, id(9))
})

const memory = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial))
  const writes: string[] = []
  const store = {
    getItem: (key: string) => Promise.resolve(values.get(key) ?? null),
    setItem: (key: string, value: string) => {
      writes.push(key)
      values.set(key, value)
      return Promise.resolve()
    },
    removeItem: (key: string) => {
      values.delete(key)
      return Promise.resolve()
    },
  } as unknown as KeyValueStore
  return { store, values, writes }
}

const SAVED = {
  scope: { userId: 'ada', organizationId: 'org-1', teamId: 'team-1' },
  snapshot: { version: 1 as const, selected: 'channels', stacks: { channels: ['/channels', room(1)] } },
}

test('a run of taps is written once, and read back as it was', async () => {
  const { store, writes } = memory()
  const { report, messages } = faults()
  const storage = new NavigationStorage(report, store)
  storage.save({ ...SAVED, snapshot: { ...SAVED.snapshot, selected: 'comms' } })
  storage.save(SAVED)
  storage.flush()
  storage.flush()
  assert.equal(writes.length, 1)
  assert.deepEqual(await storage.load(), SAVED)
  storage.save(SAVED)
  storage.clear()
  storage.flush()
  await settled()
  assert.equal(writes.length, 1)
  assert.equal(await storage.load(), null)
  assert.deepEqual(messages(), [])
})

test('what is not a saved history is no history', () => {
  for (const value of [null, '', '{', '[]', '{}', JSON.stringify({ ...SAVED, scope: { userId: 'ada' } }),
    JSON.stringify({ scope: SAVED.scope, snapshot: { version: 9 } })]) {
    assert.equal(parseSavedNavigation(value), null)
  }
})

test('a closed group stays closed, also when it was closed before the last ones were read', async () => {
  const KEY = 'nessie.core.menu-folds.v1'
  const stored = '{"clients/inbox":false,"clients/lists":false,"x":7}'
  const { store, values } = memory({ [KEY]: stored })
  const { report, messages } = faults()
  const folds = new FoldStorage(report, store)
  folds.set('clients', 'lists', true)
  values.set(KEY, stored)
  await folds.load()
  assert.equal(folds.expanded('clients', 'inbox', true), false)
  assert.equal(folds.expanded('clients', 'lists', false), true)
  assert.equal(folds.expanded('x', '', true), true)
  assert.equal(folds.expanded('dev', 'tickets', true), true)
  assert.deepEqual(messages(), [])
})
