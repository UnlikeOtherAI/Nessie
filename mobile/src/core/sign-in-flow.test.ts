import assert from 'node:assert/strict'
import test from 'node:test'
import type { NativeLocale } from '../i18n/native-locale'
import type { ExternalAuthTerminalResult } from '../lib/external-auth-result'
import type { CodeExchange, PasswordSignIn, SessionOutcome, SignedInSession } from './contract'
import { answer, faults, FakeSecretKeep, meOf, sessionOf, settled, signedIn } from './core-fixtures'
import { problemText, signInCopy } from './sign-in/copy'
import { challengeOf, SignInFlow, type SignInHost } from './sign-in/flow'
import { readPending, type SignInIntent } from './sign-in/intent'
import { passwordProblems } from './sign-in/password'
import { endedReason, problemOf, refusedAnswer, type SignInProblem } from './sign-in/problems'

const API = 'https://api.nessie.works'
const CALLBACK = 'nessie://auth/callback'
const SIGN_IN: SignInIntent = { kind: 'sign-in' }
const HERE = { organizationId: 'org-2', teamId: 'team-2' }

type Browser = (authorizeUrl: string, state: string) => Promise<ExternalAuthTerminalResult>
const returned = (query: string): ExternalAuthTerminalResult =>
  ({ kind: 'callback', callbackUrl: `${CALLBACK}?${query}` })
const ended = (kind: 'cancelled' | 'error'): ExternalAuthTerminalResult =>
  ({ kind, callbackUrl: CALLBACK })

type Options = {
  browser?: Browser
  outcome?: SessionOutcome | Promise<SessionOutcome>
  session?: SignedInSession | null
  respond?: (path: string) => Promise<Response>
  secrets?: FakeSecretKeep
  /** Picked on the sign-in screen. */
  language?: NativeLocale
}

const setUp = ({
  browser = (_url, state) => Promise.resolve(returned(`state=${state}&code=the-code`)),
  outcome = signedIn(), session = null, secrets = new FakeSecretKeep(), language,
  respond = () => Promise.resolve(answer({ authorizeUrl: 'https://id.example.com/authorize?x=1' })),
}: Options = {}) => {
  const { report, messages } = faults()
  const asked: string[] = []
  const exchanged: { exchange: CodeExchange; addAccount: boolean }[] = []
  const typed: { input: PasswordSignIn; addAccount: boolean }[] = []
  const arrived: SignInIntent[] = []
  const failed: SignInProblem[] = []
  let seed = 0
  const host: SignInHost = {
    apiOrigin: API, callbackUrl: CALLBACK, secrets, report,
    browse: (url, _callback, state) => browser(url, state),
    exchange: (exchange, addAccount) => {
      exchanged.push({ exchange, addAccount })
      return Promise.resolve(outcome)
    },
    signInWithPassword: (input, addAccount) => {
      typed.push({ input, addAccount })
      return Promise.resolve(outcome)
    },
    session: () => Promise.resolve(session),
    random: count => new Uint8Array(count).fill(seed += 1),
    fetch: url => {
      asked.push(url.replace(API, ''))
      return respond(url.replace(API, ''))
    },
    theme: () => 'forest', language: () => Promise.resolve(language ?? null),
    arrived: intent => { arrived.push(intent) },
    failed: problem => { failed.push(problem) },
  }
  return { flow: new SignInFlow(host), asked, exchanged, typed, arrived, failed, messages, secrets }
}

const stateOf = (asked: readonly string[]): string =>
  new URLSearchParams(asked[0]?.split('?')[1]).get('state') ?? ''

test('the challenge is the one of RFC 7636', () => {
  assert.equal(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
})

test('a sign-in asks with a challenge and exchanges the code with the verifier it kept', async () => {
  const { flow, asked, exchanged, arrived, failed, messages, secrets } = setUp()
  await flow.start('uoa', SIGN_IN)
  const query = new URLSearchParams(asked[0]?.split('?')[1])
  assert.equal(asked[0]?.split('?')[0], '/api/auth/providers/uoa/authorize')
  assert.deepEqual([...query.keys()].sort(), ['codeChallenge', 'redirectUri', 'state', 'theme'])
  assert.equal(query.get('redirectUri'), CALLBACK)
  const { exchange, addAccount } = exchanged[0] ?? assert.fail()
  assert.equal(challengeOf(exchange.codeVerifier), query.get('codeChallenge'))
  assert.notEqual(exchange.codeVerifier, query.get('state'))
  assert.deepEqual([exchange.code, exchange.redirectUri, addAccount], ['the-code', CALLBACK, false])
  assert.deepEqual([arrived, failed, messages(), secrets.held], [[SIGN_IN], [], [], null])
  assert.deepEqual(flow.getState(), { busy: null, problem: null })
})

test('the provider wears the palette of the app, and hears of it again with the code', async () => {
  const { flow, asked, exchanged } = setUp()
  await flow.start('uoa', SIGN_IN)
  assert.match(asked[0] ?? '', /[?&]theme=forest(&|$)/)
  const { theme, locale, organizationId } = exchanged[0]?.exchange ?? {}
  assert.deepEqual([theme, locale, organizationId], ['forest', undefined, undefined])
})

test('a language picked on the sign-in screen goes with a sign-in, and with nothing else', async () => {
  const languageOf = async (intent: SignInIntent, provider = 'uoa'): Promise<string | undefined> => {
    const { flow, exchanged } = setUp({ language: 'cs', session: sessionOf() })
    await flow.start(provider, intent)
    return (exchanged[0] ?? assert.fail()).exchange.locale
  }
  assert.equal(await languageOf(SIGN_IN), 'cs')
  // The server refuses a language beside the proof for one team, and an added account keeps its own.
  assert.equal(await languageOf({ kind: 'team', team: HERE, userId: 'ada' }), undefined)
  assert.equal(await languageOf({ kind: 'add-account' }), undefined)
  // Another provider keeps no language. It is saved with the person's other choices once they are in.
  assert.equal(await languageOf(SIGN_IN, 'okta'), undefined)
})

test('an invitation is answered at the sign-in of its organisation, before the code and with it', async () => {
  const { flow, asked, exchanged } = setUp()
  await flow.start('uoa', { kind: 'sign-in', team: HERE })
  assert.match(asked[0] ?? '', /[?&]organizationId=org-2(&|$)/)
  assert.equal(exchanged[0]?.exchange.organizationId, 'org-2')
  const proof = setUp({ session: sessionOf() })
  await proof.flow.start('uoa', { kind: 'team', team: HERE, userId: 'ada' })
  assert.doesNotMatch(proof.asked[0] ?? '', /organizationId/)
  assert.equal(proof.exchanged[0]?.exchange.organizationId, undefined)
})

test('a team is only a hint, and another account is always asked which one', async () => {
  const invited = setUp()
  await invited.flow.start('uoa', { kind: 'sign-in', team: HERE })
  assert.match(invited.asked[0] ?? '', /teamHint=team-2/)
  const second = setUp()
  await second.flow.start('uoa', { kind: 'add-account' })
  assert.match(second.asked[0] ?? '', /prompt=select_account/)
  assert.equal(second.exchanged[0]?.addAccount, true)
})

test('a return with another state, or with none, is never exchanged', async () => {
  for (const query of ['state=other&code=c', 'code=c', 'state=a&state=b&code=c']) {
    const { flow, exchanged, failed, secrets } = setUp({ browser: () => Promise.resolve(returned(query)) })
    await flow.start('uoa', SIGN_IN)
    assert.deepEqual([exchanged, failed, secrets.held], [[], [{ reason: 'failed' }], null], query)
    assert.equal(flow.getState().busy, null, query)
  }
})

test('one return finishes one sign-in, however often it comes', async () => {
  let link = ''
  let opened: SignInFlow | null = null
  const { flow, exchanged, arrived } = setUp({ browser: async (_url, state) => {
    link = `${CALLBACK}?state=${state}&code=the-code`
    // Android hands the address to the app as a link while the browser still closes.
    void opened?.finish(link)
    await settled()
    return { kind: 'callback', callbackUrl: link }
  } })
  opened = flow
  await flow.start('uoa', SIGN_IN)
  await flow.finish(link)
  assert.equal(exchanged.length, 1)
  assert.equal(arrived.length, 1)
})

test('a return finishes a sign-in that an earlier run of the app started', async () => {
  const secrets = new FakeSecretKeep()
  const before = setUp({ secrets, browser: () => new Promise(() => undefined) })
  void before.flow.start('uoa', SIGN_IN)
  await settled()
  const after = setUp({ secrets })
  const link = `${CALLBACK}?state=${stateOf(before.asked)}&code=the-code`
  await after.flow.finish(link)
  assert.equal(after.exchanged[0]?.exchange.providerId, 'uoa')
  assert.deepEqual(after.arrived, [SIGN_IN])
  // The same address, opened once more, finds nothing.
  await setUp({ secrets }).flow.finish(link)
  assert.equal(after.exchanged.length, 1)
})

test('a return that nothing waits for leaves a sign-in in progress alone', async () => {
  const running = setUp({ browser: () => new Promise(() => undefined) })
  void running.flow.start('uoa', SIGN_IN)
  await settled()
  await running.flow.finish(`${CALLBACK}?state=forged&code=c`)
  assert.equal(running.flow.getState().busy, 'uoa')
  assert.deepEqual([running.exchanged, running.failed], [[], []])
  assert.notEqual(running.secrets.held, null)
})

test('closing the browser says so, and a return that comes after it still counts', async () => {
  const { flow, asked, exchanged, failed } = setUp({ browser: () => Promise.resolve(ended('cancelled')) })
  await flow.start('uoa', SIGN_IN)
  assert.deepEqual(failed, [{ reason: 'cancelled' }])
  await flow.finish(`${CALLBACK}?state=${stateOf(asked)}&code=the-code`)
  assert.equal(exchanged.length, 1)
  assert.equal(flow.getState().problem, null)
})

test('the proof of one person never opens a team for another', async () => {
  const intent: SignInIntent = { kind: 'team', team: HERE, userId: 'ada', address: '/projects/p1' }
  const same = setUp({ session: sessionOf() })
  await same.flow.start('uoa', intent)
  assert.deepEqual(same.exchanged[0]?.exchange.expectedTeam, HERE)
  assert.deepEqual(same.arrived, [intent])
  for (const session of [null, sessionOf({ me: meOf({ user: 'grace' }) })]) {
    const other = setUp({ session })
    await other.flow.start('uoa', intent)
    assert.deepEqual([other.exchanged, other.failed], [[], [{ reason: 'otherTeam' }]])
  }
})

test('every refusal has its own reason, before the browser opens and after', async () => {
  const early: [() => Promise<Response>, SignInProblem][] = [
    [() => Promise.reject(new TypeError('Network request failed')), { reason: 'offline' }],
    [() => Promise.resolve(new Response('{}', { status: 429, headers: { 'retry-after': '90' } })),
      { reason: 'limited', minutes: 2 }],
    [() => Promise.resolve(new Response('no json', { status: 503 })), { reason: 'unavailable' }],
    [() => Promise.resolve(answer({ code: 'PROVIDER_NOT_FOUND' }, 404)), { reason: 'providerGone' }],
    [() => Promise.resolve(answer({ authorizeUrl: 'javascript:alert(1)' })), { reason: 'failed' }],
  ]
  for (const [respond, problem] of early) {
    const { flow, failed, secrets } = setUp({ respond })
    await flow.start('uoa', SIGN_IN)
    assert.deepEqual([failed, secrets.held], [[problem], null], problem.reason)
  }
  const late: [SessionOutcome, SignInProblem][] = [
    [{ kind: 'unavailable', status: null }, { reason: 'offline' }],
    [{ kind: 'unavailable', status: 429, retryAfterSeconds: 61 }, { reason: 'limited', minutes: 2 }],
    [{ kind: 'unavailable', status: 502 }, { reason: 'unavailable' }],
    [{ kind: 'refused', code: 'ACCOUNT_LIMIT_REACHED' }, { reason: 'accountLimit' }],
    [{ kind: 'signed-out', code: 'SERVICE_ACCESS_DENIED' }, { reason: 'accessDenied' }],
    [{ kind: 'signed-out', code: 'SOMETHING_NEW' }, { reason: 'failed' }],
    [{ kind: 'reauthorise', code: 'INTERACTION_REQUIRED' }, { reason: 'unconfirmed' }],
  ]
  for (const [outcome, problem] of late) {
    const { flow, failed } = setUp({ outcome })
    await flow.start('uoa', SIGN_IN)
    assert.deepEqual(failed, [problem], JSON.stringify(outcome))
  }
  const refused = setUp({ browser: (_url, state) => Promise.resolve(returned(`state=${state}&error=access_denied`)) })
  await refused.flow.start('uoa', SIGN_IN)
  assert.deepEqual([refused.failed, refused.exchanged], [[{ reason: 'cancelled' }], []])
})

test('no report names an address, a code, a state or a verifier', async () => {
  const secret = 'the-code'
  const broken = setUp({ respond: () => Promise.resolve(answer({ authorizeUrl: `ftp://${secret}` })) })
  await broken.flow.start('uoa', SIGN_IN)
  assert.equal(broken.messages().length, 1)
  for (const message of broken.messages()) {
    assert.doesNotMatch(message, new RegExp(`${secret}|[0-9a-f]{32}|://`))
  }
})

test('a record of another shape counts as expired, and an address outside the app is dropped', () => {
  const record = { providerId: 'uoa', verifier: 'v'.repeat(43), redirectUri: CALLBACK, intent: SIGN_IN }
  assert.deepEqual(readPending(JSON.stringify(record)), record)
  assert.deepEqual(readPending(JSON.stringify({ ...record, theme: 'forest' })), { ...record, theme: 'forest' })
  for (const over of [{ verifier: 'short' }, { providerId: '' }, { redirectUri: '' }, { intent: { kind: 'other' } },
    { intent: { kind: 'team', userId: 'ada' } }, { theme: 'system' }]) {
    assert.equal(readPending(JSON.stringify({ ...record, ...over })), null)
  }
  assert.equal(readPending('{'), null)
  const team = { kind: 'team', team: HERE, userId: 'ada' }
  const kept = (address: string) => readPending(JSON.stringify({ ...record, intent: { ...team, address } }))?.intent
  assert.deepEqual(kept('/projects/p1'), { ...team, address: '/projects/p1' })
  for (const address of ['//example.com', 'https://example.com', '/a\\b']) assert.deepEqual(kept(address), team)
})

test('providers a person cannot use here are left out, and an empty installation says so', async () => {
  const uoa = { providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI', enabled: true }
  const local = { providerId: 'local', type: 'local-bootstrap', label: 'Password', enabled: true }
  const some = setUp({ respond: () => Promise.resolve(answer([uoa, { ...uoa, enabled: false }, local])) })
  assert.deepEqual(await some.flow.providers(), {
    providers: [{ providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI' }], passwordProvider: 'local', firstRun: false,
  })
  const empty = setUp({ respond: path => Promise.resolve(answer(
    path === '/api/auth/me' ? { bootstrapMode: true, bootstrapUrl: '/bootstrap' } : [local])) })
  assert.deepEqual(await empty.flow.providers(), { providers: [], passwordProvider: null, firstRun: true })
  // Its first account was made, and signed out. The password is the only way back.
  const left = setUp({ respond: path => Promise.resolve(
    path === '/api/auth/me' ? answer({}, 401) : answer([local])) })
  assert.deepEqual(await left.flow.providers(), { providers: [], passwordProvider: 'local', firstRun: false })
})

test('a password signs in without a browser, beside the open account when one is added', async () => {
  const input = { email: 'ada@example.com', password: 'secret-word' }
  const { flow, asked, exchanged, typed, arrived, failed, messages, secrets } = setUp()
  await flow.password('local', input, SIGN_IN)
  await flow.password('local', input, { kind: 'add-account' })
  assert.deepEqual(typed, [{ input, addAccount: false }, { input, addAccount: true }])
  assert.deepEqual([asked, exchanged, secrets.held, failed, messages()], [[], [], null, [], []])
  assert.deepEqual(arrived, [SIGN_IN, { kind: 'add-account' }])
  assert.deepEqual(flow.getState(), { busy: null, problem: null })
})

test('a wrong password says so, and one sign-in runs at a time', async () => {
  const input = { email: 'ada@example.com', password: 'secret-word' }
  const wrong = setUp({ outcome: { kind: 'signed-out', code: 'INVALID_CREDENTIALS' } })
  await wrong.flow.password('local', input, SIGN_IN)
  assert.deepEqual([wrong.flow.getState(), wrong.arrived],
    [{ busy: null, problem: { reason: 'credentials' } }, []])
  assert.equal(problemText(signInCopy('en-GB'), { reason: 'credentials' }), 'Invalid email or password.')

  let settle: (outcome: SessionOutcome) => void = () => assert.fail()
  const slow = setUp({ outcome: new Promise(resolve => { settle = resolve }) })
  const first = slow.flow.password('local', input, SIGN_IN)
  assert.equal(slow.flow.getState().busy, 'local')
  await slow.flow.password('local', input, SIGN_IN)
  await slow.flow.start('uoa', SIGN_IN)
  assert.deepEqual([slow.typed.length, slow.asked], [1, []])
  settle(signedIn())
  await first
  assert.equal(slow.flow.getState().busy, null)
})

test('a password form names what is missing before anything is sent', () => {
  const words = signInCopy('en-GB').firstRun
  assert.deepEqual(passwordProblems({ email: ' ', password: '' }, words),
    { email: words.required, password: words.required })
  assert.deepEqual(passwordProblems({ email: 'ada', password: 'x' }, words), { email: words.invalidEmail })
  assert.deepEqual(passwordProblems({ email: ' ada@localhost ', password: 'x' }, words), {})
})

test('every problem has words in every language', () => {
  const locales = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it'] as const
  const keysOf = (value: object, path = ''): string[] => Object.entries(value).flatMap(([key, inner]) =>
    typeof inner === 'object' && inner !== null ? keysOf(inner as object, `${path}${key}.`) : [`${path}${key}`])
  const keys = keysOf(signInCopy('en-GB'))
  for (const locale of locales) {
    const copy = signInCopy(locale)
    assert.deepEqual(keysOf(copy), keys, locale)
    assert.match(problemText(copy, { reason: 'limited', minutes: 7 }), /7/, locale)
  }
  assert.equal(endedReason('ACCOUNT_DEACTIVATED'), 'deactivated')
  assert.equal(endedReason('SESSION_EXPIRED'), 'ended')
  assert.deepEqual(refusedAnswer(429, null, null), { reason: 'limited', minutes: 10 })
  assert.deepEqual(problemOf({ kind: 'refused', code: 'UOA_IDENTITY_CONFLICT' }), { reason: 'accountConflict' })
})
