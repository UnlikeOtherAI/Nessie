import assert from 'node:assert/strict'
import test from 'node:test'

import type { SessionPayload } from '@nessie/client-core'
import {
  FAMILY_SIGN_UP_PATH, forgetFamilySignUpAnswers, keepFamilySignUpAnswers, readFamilySignUpAnswers,
  readKeptFamilySignUpAnswers,
} from '../src/lib/family-sign-up.js'
import { teamSwitchDestination } from '../src/lib/tenant-navigation.js'
import { complete, envelope, payload, seedPending } from './support/external-auth-completion-fixture.js'

/**
 * The family website's sign-up and the family address
 * (docs/plans/2026-11-17-family-teams/build.md, "As built" → address and creation).
 */

const SIGN_UP = '?launch=sso&intent=family&family=The%20Carters&adults=2&children=3&help=homework,shopping,nope'

type TabGlobals = { window?: unknown; document?: unknown }

/**
 * One tab's storage for one test. The admin's unit tests share a process, so
 * the globals are put back afterwards: a `document` left behind breaks the
 * next file that expects a real one, and a `window` replaced in between hides
 * what this test stored.
 */
const withTabStorage = async (run: (store: Map<string, string>) => void | Promise<void>): Promise<void> => {
  const globals = globalThis as unknown as TabGlobals
  const hadWindow = 'window' in globals
  const hadDocument = 'document' in globals
  const before = { window: globals.window, document: globals.document }
  const store = new Map<string, string>()
  const sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  }
  Object.assign(globalThis, { window: { sessionStorage }, document: { cookie: '' } })
  try {
    await run(store)
  } finally {
    if (hadWindow) globals.window = before.window
    else delete globals.window
    if (hadDocument) globals.document = before.document
    else delete globals.document
  }
}

test('the answers a family sign-up carries are read from the link and bounded', () => {
  assert.deepEqual(readFamilySignUpAnswers(SIGN_UP), {
    name: 'The Carters', adults: 2, children: 3, help: ['homework', 'shopping'],
  })
  // Untrusted text from a link: impossible counts are unknown, the name is bounded.
  const odd = readFamilySignUpAnswers(`?intent=family&family=${'x'.repeat(300)}&adults=0&children=12&help=chat,chat`)
  assert.equal(odd?.name.length, 100)
  assert.equal(odd?.adults, null)
  assert.equal(odd?.children, null)
  assert.deepEqual(odd?.help, ['chat'])
  // The return from the provider carries the intent alone, and an ordinary sign-in none.
  assert.equal(readFamilySignUpAnswers('?intent=family'), null)
  assert.equal(readFamilySignUpAnswers('?launch=sso'), null)
  assert.equal(FAMILY_SIGN_UP_PATH, '/login?intent=family')
})

test('the answers wait in this tab’s storage, never in a cookie, until the setup screen uses them', async () => {
  await withTabStorage((store) => {
    const answers = readFamilySignUpAnswers(SIGN_UP)
    assert.ok(answers)
    keepFamilySignUpAnswers(answers)
    assert.deepEqual(readKeptFamilySignUpAnswers(), answers)
    assert.equal((globalThis as unknown as { document: { cookie: string } }).document.cookie, '')
    store.set('nessie.admin.family-sign-up', '{"name":1}')
    assert.equal(readKeptFamilySignUpAnswers(), null, 'a tampered record is ignored')
    keepFamilySignUpAnswers(answers)
    forgetFamilySignUpAnswers()
    assert.equal(readKeptFamilySignUpAnswers(), null)
  })
})

test('a first sign-in from no doorway goes where any sign-in goes: no app offers the other', async () => {
  const state = await seedPending({})
  const result = await complete({
    callback: envelope('code', state).callback,
    login: async () => ({ ...payload(), firstSignIn: true }) as SessionPayload,
  })
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
})

test('a returning person, and a family sign-up, keep their own landing', async () => {
  const returning = await complete({
    callback: envelope('code', await seedPending({})).callback,
    login: async () => payload() as SessionPayload,
  })
  assert.deepEqual(returning, { claimed: true, outcome: 'completed', returnPath: '/channels' })
  const familySignUp = await complete({
    callback: envelope('code', await seedPending({ returnPath: FAMILY_SIGN_UP_PATH })).callback,
    login: async () => ({ ...payload(), firstSignIn: true }) as SessionPayload,
  })
  assert.equal(familySignUp.claimed && familySignUp.outcome === 'completed' ? familySignUp.returnPath : null,
    FAMILY_SIGN_UP_PATH)
})

const FAMILY_APP = 'https://family.nessie.works/app'

test('switching to a family goes to the family address; inside it, the router moves', () => {
  const facts = { canonicalOrigin: 'https://nessie.works', currentHostServesApp: true, inNativeShell: false }
  assert.deepEqual(teamSwitchDestination({ ...facts, currentHost: 'acme.nessie.works', currentHostIsTenant: true,
    currentTeamPrefix: '/design', teamUrl: FAMILY_APP, landingPath: '/setup' }),
  { kind: 'document', href: 'https://family.nessie.works/app/setup' })
  assert.deepEqual(teamSwitchDestination({ ...facts, currentHost: 'family.nessie.works', currentHostIsTenant: false,
    currentTeamPrefix: '/app', teamUrl: FAMILY_APP }), { kind: 'in-app', path: '/channels' })
  // From the family address to a work team: that team's own address.
  assert.deepEqual(teamSwitchDestination({ ...facts, currentHost: 'family.nessie.works', currentHostIsTenant: false,
    currentTeamPrefix: '/app', teamUrl: 'https://acme.nessie.works/design' }),
  { kind: 'document', href: 'https://acme.nessie.works/design/channels' })
})

test('a sign-in on the family address completes on /app/login; a team path never does', async () => {
  const { configureTeamPath } = await import('../src/lib/team-path.js')
  const { parseWebAuthCallbackUrl } = await import('../src/lib/external-auth-callback.js')
  const origin = 'https://family.nessie.works'
  try {
    configureTeamPath('/app', origin, { interfaceFolder: true })
    assert.deepEqual(parseWebAuthCallbackUrl(`${origin}/app/login?code=c&state=s`, origin), {
      callback: { code: 'c', kind: 'code', state: 's' }, redirectUri: `${origin}/app/login`,
    })
    assert.equal(parseWebAuthCallbackUrl(`${origin}/login?code=c&state=s`, origin), null)
    // A team path is the router's basename too, but its sign-in arrives through the portable copy.
    configureTeamPath('/design', 'https://nessie.works')
    assert.equal(parseWebAuthCallbackUrl('https://acme.nessie.works/design/login?code=c&state=s',
      'https://acme.nessie.works'), null)
  } finally {
    configureTeamPath('/')
  }
})

test('only a sign-in this tab launched marks the kept answers for creation without asking', async () => {
  const { markFamilySignUpLaunched } = await import('../src/lib/family-sign-up.js')
  await withTabStorage(() => {
    const answers = readFamilySignUpAnswers(SIGN_UP)
    assert.ok(answers)
    keepFamilySignUpAnswers(answers)
    assert.equal(readKeptFamilySignUpAnswers()?.launched, undefined)
    markFamilySignUpLaunched()
    assert.equal(readKeptFamilySignUpAnswers()?.launched, true)
    forgetFamilySignUpAnswers()
    markFamilySignUpLaunched()
    assert.equal(readKeptFamilySignUpAnswers(), null, 'nothing kept, nothing marked')
  })
})
