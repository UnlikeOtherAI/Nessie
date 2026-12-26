import assert from 'node:assert/strict'
import test from 'node:test'
import { accountOf, faults, FakeClock, FakeSessionModule, meOf, sessionOf, settled, signedIn } from './core-fixtures'
import type { SessionOutcome } from './contract'
import { RETRY_SECONDS, SessionStore, type SessionChange } from './session/store'

const setUp = (module = new FakeSessionModule()) => {
  const clock = new FakeClock()
  const { report, messages } = faults()
  const store = new SessionStore(module, report, clock)
  const changes: SessionChange[] = []
  store.subscribe(change => { changes.push(change) })
  return { module, clock, messages, store, changes }
}

test('a start asks for the last account and signs in with its answer', async () => {
  const { module, store, changes } = setUp()
  module.prepare('restore', signedIn())
  assert.equal(store.getState().phase, 'restoring')
  await store.restore()
  assert.deepEqual(module.calls, ['restore last'])
  assert.equal(store.session()?.token, 'bearer-1')
  assert.equal(changes.at(-1)?.retired, null)
})

test('a renewal by native code changes the bearer and retires nothing', async () => {
  const { module, store, changes } = setUp()
  module.prepare('restore', signedIn())
  await store.restore()
  module.emit(signedIn({ token: 'bearer-2' }))
  assert.equal(store.session()?.token, 'bearer-2')
  assert.equal(store.session()?.generation, 'g1')
  assert.deepEqual(changes.map(({ retired }) => retired), changes.map(() => null))
})

test('another team retires the generation of the one before it', async () => {
  const { module, store, changes } = setUp()
  module.prepare('restore', signedIn())
    .prepare('switchTeam', signedIn({ generation: 'g2', me: meOf({ team: 'team-2' }) }))
  await store.restore()
  await store.switchTeam({ kind: 'uoa', organizationId: 'org-1', teamId: 'team-2' })
  assert.equal(changes.at(-1)?.retired, 'g1')
  assert.equal(store.session()?.me.context.teamId, 'team-2')
})

test('a team that wants a new proof leaves the person where they are', async () => {
  const { module, store, changes } = setUp()
  module.prepare('restore', signedIn()).prepare('switchTeam', { kind: 'reauthorise', code: 'SSO_TEAM_REAUTH_REQUIRED' })
  await store.restore()
  const before = changes.length
  const outcome = await store.switchTeam({ kind: 'uoa', organizationId: 'org-1', teamId: 'team-2' })
  assert.equal(outcome.kind, 'reauthorise')
  assert.equal(changes.length, before)
  assert.equal(store.session()?.generation, 'g1')
})

test('an unreachable server is asked again, less and less often, and never signs anybody out', async () => {
  const { module, clock, store } = setUp()
  module.prepare('restore', { kind: 'unavailable', status: null }, { kind: 'unavailable', status: 503 }, signedIn())
  await store.restore()
  const [first, second] = RETRY_SECONDS
  assert.deepEqual(store.getState(), { phase: 'unavailable', status: null, retryAt: first * 1000 })
  clock.advance(first * 1000 - 1)
  assert.equal(module.calls.length, 1)
  clock.advance(1)
  await settled()
  assert.deepEqual(store.getState(), { phase: 'unavailable', status: 503, retryAt: (first + second) * 1000 })
  clock.advance(second * 1000)
  await settled()
  assert.equal(store.getState().phase, 'signed-in')
})

test('the server may ask for a longer wait, and the person may end it', async () => {
  const { module, store } = setUp()
  module.prepare('restore', { kind: 'unavailable', status: 429, retryAfterSeconds: 90 }, signedIn())
  await store.restore()
  const state = store.getState()
  assert.equal(state.phase === 'unavailable' && state.retryAt, 90_000)
  store.retryNow()
  await settled()
  assert.equal(store.getState().phase, 'signed-in')
})

test('a renewal that finds no connection keeps the open session', async () => {
  const { module, store } = setUp()
  module.prepare('restore', signedIn(), { kind: 'unavailable', status: null })
  await store.restore()
  await store.restore(null)
  assert.equal(store.session()?.token, 'bearer-1')
})

test('signing out hides the screens first and then opens the next account', async () => {
  const { module, store, changes } = setUp()
  module.signedInHere = [accountOf(null, 'ada'), accountOf('0123456789abcdef', 'grace')]
  module.prepare('restore', signedIn(),
    signedIn({ slot: '0123456789abcdef', generation: 'g2', me: meOf({ user: 'grace' }) }))
  await store.restore()
  const before = changes.length
  await store.signOut(null)
  assert.equal(changes[before]?.next.phase, 'restoring')
  assert.equal(changes[before]?.retired, 'g1')
  assert.deepEqual(module.calls, ['restore last', 'signOut original', 'restore 0123456789abcdef'])
  assert.equal(store.session()?.me.user.id, 'grace')
})

test('a renewal that ends after a sign-out brings nobody back', async () => {
  const { module, store, changes } = setUp()
  module.signedInHere = [accountOf(null, 'ada')]
  module.prepare('restore', signedIn())
  await store.restore()
  let answer = (_outcome: SessionOutcome): void => {}
  const language = store.renewWith(new Promise(resolve => { answer = outcome => resolve(JSON.stringify(outcome)) }))
  const leaving = store.signOut(null)
  answer(signedIn({ token: 'bearer-2' }))
  module.emit(signedIn({ token: 'bearer-3' }))
  await Promise.all([language, leaving])
  module.emit(signedIn({ token: 'bearer-4' }))
  assert.deepEqual(store.getState(), { phase: 'signed-out' })
  assert.deepEqual(changes.slice(-2).map(({ next }) => next.phase), ['restoring', 'signed-out'])

  // Signing in again is not late news.
  module.signedInHere = [accountOf(null, 'ada')]
  module.prepare('exchange', signedIn({ token: 'bearer-5' }))
  await store.exchange(CODE, false)
  module.emit(signedIn({ token: 'bearer-6' }))
  assert.equal(store.session()?.token, 'bearer-6')
})

test('late news of an account that was left does not close the one opened after it', async () => {
  const { module, store } = setUp()
  module.signedInHere = [accountOf(null, 'ada'), accountOf('0123456789abcdef', 'grace')]
  module.prepare('restore', signedIn(),
    signedIn({ slot: '0123456789abcdef', generation: 'g2', me: meOf({ user: 'grace' }) }))
  await store.restore()
  let answer = (_outcome: SessionOutcome): void => {}
  const language = store.renewWith(new Promise(resolve => { answer = outcome => resolve(JSON.stringify(outcome)) }))
  await store.signOut(null)
  answer({ kind: 'signed-out' })
  await language
  assert.equal(store.session()?.me.user.id, 'grace')
})

test('signing the only account out ends at sign-in', async () => {
  const { module, store } = setUp()
  module.signedInHere = [accountOf(null, 'ada')]
  module.prepare('restore', signedIn())
  await store.restore()
  await store.signOut(null)
  assert.deepEqual(store.getState(), { phase: 'signed-out' })
})

test('signing out ends every sign-in of the person, and never opens another of theirs', async () => {
  const { module, store, messages } = setUp()
  module.signedInHere = [accountOf(null, 'ada'), accountOf('0123456789abcdef', 'ada')]
  module.prepare('restore', signedIn())
  await store.restore()
  await store.accounts()
  // The server cannot be asked at sign-out, so what it said last decides.
  module.accounts = () => Promise.reject(new Error('offline'))
  await store.signOut(null)
  assert.deepEqual(module.calls, ['restore last', 'signOut original', 'signOut 0123456789abcdef'])
  assert.deepEqual(store.getState(), { phase: 'signed-out' })
  assert.deepEqual(messages(), ['offline'])
})

const CODE = { providerId: 'uoa', code: 'code', codeVerifier: 'verifier', redirectUri: 'nessie://return' }

test('a person who signs in again is on the device once', async () => {
  const { module, store, messages } = setUp()
  const [first, again] = ['0123456789abcdef', 'fedcba9876543210']
  module.signedInHere = [accountOf(null, 'ada'), accountOf(first, 'grace')]
  module.prepare('restore', { kind: 'refused', code: 'SESSION_ENDED' })
  await store.restore()
  // Their first credential is still there: the refusal may have been the server's mistake.
  module.signedInHere.push(accountOf(again, 'ada'))
  module.prepare('exchange', signedIn({ slot: again }))
  assert.equal((await store.exchange(CODE, false)).kind, 'signed-in')
  assert.deepEqual((await store.accounts()).map(({ slot }) => slot).sort(), [first, again])
  await settled()
  assert.deepEqual(module.calls.filter(call => call.startsWith('signOut')), ['signOut original'])
  assert.deepEqual(module.signedInHere.map(({ slot }) => slot), [first, again])

  // Somebody else beside them, and a proof for a team, end nothing.
  module.signedInHere.push(accountOf('00000000ffffffff', 'joan'))
  module.prepare('exchange', signedIn({ slot: '00000000ffffffff', me: meOf({ user: 'joan' }) }),
    signedIn({ slot: '00000000ffffffff', me: meOf({ user: 'joan' }) }))
  await store.exchange(CODE, true)
  await settled()
  await store.exchange({ ...CODE, expectedTeam: { organizationId: 'org-1', teamId: 'team-2' } }, false)
  await settled()
  assert.deepEqual(module.calls.filter(call => call.startsWith('signOut')), ['signOut original'])
  assert.deepEqual(messages(), [])
})

test('an account that cannot be opened leaves the person in the one they have', async () => {
  const { module, store } = setUp()
  module.prepare('restore', signedIn(), { kind: 'signed-out' })
  await store.restore()
  const outcome = await store.switchAccount('0123456789abcdef')
  assert.equal(outcome.kind, 'signed-out')
  assert.equal(store.session()?.me.user.id, 'ada')
})

test('a newer record is taken only for the same person in the same team', async () => {
  const { module, store } = setUp()
  module.prepare('restore', signedIn())
  await store.restore()
  store.learnMe('g1', meOf({ order: ['admin'] }))
  assert.deepEqual(store.session()?.me.user.preferences?.navigationSections, { 'team-1': ['admin'] })
  store.learnMe('g1', meOf({ user: 'grace' }))
  store.learnMe('g1', meOf({ team: 'team-2' }))
  store.learnMe('g0', meOf())
  assert.equal(store.session()?.me.user.id, 'ada')
  assert.equal(store.session()?.me.context.teamId, 'team-1')
  assert.deepEqual(store.session()?.me.user.preferences?.navigationSections, { 'team-1': ['admin'] })
})

test('a refusal ends the session with its reason', async () => {
  const { module, store, changes } = setUp()
  module.prepare('restore', signedIn())
  await store.restore()
  store.refuse('TEAM_ARCHIVED')
  assert.deepEqual(store.getState(), { phase: 'refused', code: 'TEAM_ARCHIVED' })
  assert.equal(changes.at(-1)?.retired, 'g1')
})

test('an answer nobody can read is reported without its text and signs nobody out', async () => {
  const { module, store, messages } = setUp()
  module.prepare('restore', signedIn())
  await store.restore()
  module.emit('{"kind":"signed-in","session":{"token":"a-secret-bearer"}}')
  module.emit('a-secret-bearer')
  assert.equal(store.session()?.token, 'bearer-1')
  assert.equal(messages().length, 2)
  assert.ok(messages().every(message => !message.includes('a-secret-bearer')))
})

test('the original account and a named one are told apart', async () => {
  const { module, store } = setUp()
  module.prepare('restore', signedIn(sessionOf({ slot: '0123456789abcdef' })), signedIn())
  await store.restore('0123456789abcdef')
  await store.restore(null)
  assert.deepEqual(module.calls, ['restore 0123456789abcdef', 'restore original'])
})
