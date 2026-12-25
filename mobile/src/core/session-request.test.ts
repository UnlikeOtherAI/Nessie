import assert from 'node:assert/strict'
import test from 'node:test'
import { answer, meOf, sessionOf, signedIn } from './core-fixtures'
import type { SessionOutcome, SignedInSession } from './contract'
import { createSessionRequest, SessionEndedError } from './session/request'
import { activeTeam, grantTeams, heldTeams, reachableTeams } from './session/teams'

const API = 'https://api.example.com'

/** A store whose renewal hands out `next`. */
const storeWith = (next: SignedInSession | null) => {
  let session: SignedInSession | null = sessionOf()
  const store = {
    renewals: 0,
    session: () => session,
    move: (to: SignedInSession | null) => { session = to },
    restore: (): Promise<SessionOutcome> => {
      store.renewals += 1
      session = next
      return Promise.resolve(next ? signedIn(next) : { kind: 'signed-out' })
    },
  }
  return store
}

const refusing = (stale: string) => {
  const sent: string[] = []
  return {
    sent,
    send: (url: string, init: { headers: Record<string, string> }): Promise<Response> => {
      sent.push(url)
      return Promise.resolve(answer({}, init.headers.authorization === `Bearer ${stale}` ? 401 : 200))
    },
  }
}

test('two requests refused together share one renewal and both succeed', async () => {
  const store = storeWith(sessionOf({ token: 'bearer-2' }))
  const { send, sent } = refusing('bearer-1')
  const request = createSessionRequest(store, API, send)
  const [first, second] = await Promise.all([request('/api/a'), request('/api/b')])
  assert.deepEqual([first.status, second.status], [200, 200])
  assert.equal(store.renewals, 1)
  assert.deepEqual([...sent].sort(), [`${API}/api/a`, `${API}/api/a`, `${API}/api/b`, `${API}/api/b`])
})

test('a renewal that changes nothing answers with the refusal and does not try again', async () => {
  const store = storeWith(sessionOf())
  const { send, sent } = refusing('bearer-1')
  const response = await createSessionRequest(store, API, send)('/api/a')
  assert.equal(response.status, 401)
  assert.equal(sent.length, 1)
})

test('an answer for a team that is no longer open belongs to nobody', async () => {
  const store = storeWith(null)
  const request = createSessionRequest(store, API, () => {
    store.move(sessionOf({ generation: 'g2' }))
    return Promise.resolve(answer({}))
  })
  await assert.rejects(request('/api/a'), SessionEndedError)
})

test('a bearer goes to the API origin only', async () => {
  const { send, sent } = refusing('nothing')
  const request = createSessionRequest(storeWith(null), API, send)
  await assert.rejects(request('//evil.example/a'))
  await assert.rejects(request('https://evil.example/a'))
  assert.deepEqual(sent, [])
})

test('a team directory lists the teams of this app and names the open one', () => {
  const team = (teamId: string, scope: string, active = false) =>
    ({ organizationId: 'org-1', teamId, label: teamId, interface: scope, active })
  const me = meOf({ extra: {
    auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    uoaTeams: [team('work-1', 'work', true), team('home', 'family'), team('work-2', 'work')],
  } as never })
  assert.deepEqual(reachableTeams(me, 'work').map(({ id }) => id), ['work-1', 'work-2'])
  assert.deepEqual(reachableTeams(me, 'family').map(({ id }) => id), ['home'])
  assert.equal(activeTeam(me, 'work')?.id, 'work-1')
  assert.equal(activeTeam(me, 'family'), null)
})

test('a team of the identity provider goes by our id on the screens and by its own in a switch', () => {
  const me = meOf({ extra: {
    auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    uoaTeams: [{ organizationId: 'uoa-org', teamId: 'uoa-1', avatarTeamId: 'team-1', label: 'Lab', active: true }],
  } as never })
  assert.deepEqual(JSON.parse(grantTeams(me, 'work', 'Team')), [{ id: 'team-1', label: 'Lab' }])
  assert.deepEqual(activeTeam(me, 'work')?.choice, { kind: 'uoa', organizationId: 'uoa-org', teamId: 'uoa-1' })
})

test('reads stay for the open team and the person’s others, and not for a team they have left', () => {
  const memberships = [{ organizationId: 'org-1', role: 'member', projects: [
    { projectId: 'p1', teams: [{ teamId: 'team-1' }, { teamId: 'team-2' }] },
    { projectId: 'p2', teams: [{ teamId: 'team-2' }] },
  ] }, { organizationId: 'org-2', role: 'member', projects: [{ projectId: 'p3', teams: [{ teamId: 'team-3' }] }] }]
  const ids = (extra: object) => heldTeams(meOf({ extra: extra as never }))
    .map(({ organizationId, teamId }) => `${organizationId}/${teamId}`)
  assert.deepEqual(ids({ memberships }), ['org-1/team-1', 'org-1/team-2', 'org-2/team-3'])
  // The provider's list names a team by its own id, and by ours in `avatarTeamId`.
  const auth = { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false }
  const uoaTeams = [{ teamId: 'uoa-1', avatarTeamId: 'team-1' }, { teamId: 'uoa-3', avatarTeamId: 'team-3' },
    { teamId: 'uoa-4' }]
  assert.deepEqual(ids({ auth, memberships, uoaTeams }), ['org-1/team-1', 'org-2/team-3'])
  assert.deepEqual(ids({ auth, memberships }), ['org-1/team-1', 'org-1/team-2', 'org-2/team-3'])
  assert.deepEqual(ids({ memberships: undefined }), ['org-1/team-1'])
})

test('a local team found under two projects is listed once, and an unnamed one gets a name', () => {
  const project = (projectId: string, ...teams: object[]) => ({ projectId, teams })
  const me = meOf({ extra: { memberships: [{ organizationId: 'org-1', role: 'member', projects: [
    project('p1', { teamId: 'team-1', teamName: 'Lab' }),
    project('p2', { teamId: 'team-1', teamName: 'Lab' }, { teamId: 'team-2' }),
  ] }] } as never })
  assert.deepEqual(JSON.parse(grantTeams(me, 'work', 'Team')), [
    { id: 'team-1', label: 'Lab' }, { id: 'team-2', label: 'Team' },
  ])
})
