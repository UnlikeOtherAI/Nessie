import assert from 'node:assert/strict'
import test from 'node:test'

import {
  connectErrorPresentation,
  normalizeConnectError,
} from '../src/facades/apps/connect-error-copy.js'
import {
  CONNECT_AUTHORIZATION_TIMEOUT_MS,
  CONNECT_STILL_WAITING_MS,
  authorizationLinkIsFresh,
  connectMarkerKey,
  connectReducer,
  connectShowsSlowProviderNote,
  connectSteps,
  initialConnectState,
  parseAppConnectResponse,
  parseConnectCompletionMessage,
  parseConnectMarker,
  resolveApiOrigin,
  serializeConnectMarker,
  type ConnectEvent,
  type ConnectState,
} from '../src/facades/apps/connect-flow.js'

/**
 * The connect flow's hard cases are all timing cases — a window closed before
 * the exchange landed, a message that never arrives, a provider taking two
 * minutes — so they live in a pure reducer and are driven here as event
 * sequences rather than watched through an effect.
 */

const run = (events: ConnectEvent[], from: ConnectState = initialConnectState): ConnectState =>
  events.reduce(connectReducer, from)

const authorize = (): ConnectEvent => ({
  result: {
    authorizationUrl: 'https://github.com/login/oauth/authorize?x=1',
    connectionId: 'conn-1',
    status: 'authorize',
  },
  type: 'server_result',
})

// ─── The server's answer is checked, not assumed ────────────────────────────

test('a connect response is only believed in the three shapes the server states', () => {
  assert.deepEqual(
    parseAppConnectResponse({ connectionId: 'conn-1', status: 'connected' }),
    { connectionId: 'conn-1', status: 'connected' },
  )
  assert.deepEqual(
    parseAppConnectResponse({ connectionId: 'conn-1', status: 'needs_secret' }),
    { connectionId: 'conn-1', status: 'needs_secret' },
  )
  assert.equal(parseAppConnectResponse({ connectionId: 'conn-1', status: 'ready' }), null)
  assert.equal(parseAppConnectResponse({ status: 'connected' }), null)
  assert.equal(parseAppConnectResponse(null), null)
  assert.equal(parseAppConnectResponse('connected'), null)
})

test('an authorization URL that is not http(s) is refused rather than opened', () => {
  assert.equal(
    parseAppConnectResponse({
      authorizationUrl: 'javascript:alert(1)',
      connectionId: 'conn-1',
      status: 'authorize',
    }),
    null,
  )
  assert.equal(
    parseAppConnectResponse({ connectionId: 'conn-1', status: 'authorize' }),
    null,
  )
  assert.deepEqual(
    parseAppConnectResponse({
      authorizationUrl: 'https://idp.example/authorize',
      connectionId: 'conn-1',
      status: 'authorize',
    }),
    {
      authorizationUrl: 'https://idp.example/authorize',
      connectionId: 'conn-1',
      status: 'authorize',
    },
  )
})

// ─── The completion message ─────────────────────────────────────────────────

test('only the callback page’s fixed payload counts as a completion', () => {
  assert.deepEqual(
    parseConnectCompletionMessage({ kind: 'mcp-oauth', ok: true, source: 'nessie' }),
    { ok: true },
  )
  assert.deepEqual(
    parseConnectCompletionMessage({ kind: 'mcp-oauth', ok: false, source: 'nessie' }),
    { ok: false },
  )
  assert.equal(
    parseConnectCompletionMessage({ kind: 'mcp-oauth', ok: 'yes', source: 'nessie' }),
    null,
  )
  assert.equal(parseConnectCompletionMessage({ kind: 'other', ok: true, source: 'nessie' }), null)
  assert.equal(parseConnectCompletionMessage({ kind: 'mcp-oauth', ok: true }), null)
  assert.equal(parseConnectCompletionMessage('ok'), null)
})

test('the origin a completion may come from is the API’s, never a wildcard', () => {
  assert.equal(resolveApiOrigin('', 'https://app.nessie.works'), 'https://app.nessie.works')
  assert.equal(
    resolveApiOrigin('https://api.nessie.works', 'https://app.nessie.works'),
    'https://api.nessie.works',
  )
  assert.equal(
    resolveApiOrigin('https://api.nessie.works/', 'https://app.nessie.works'),
    'https://api.nessie.works',
  )
  // A base URL we cannot parse falls back to the page's own origin — never to
  // accepting every origin.
  assert.equal(resolveApiOrigin(':::', 'https://app.nessie.works'), 'https://app.nessie.works')
})

// ─── Classifying what threw ─────────────────────────────────────────────────

test('an error carrying a known code keeps it; prose does not become a diagnosis', () => {
  assert.deepEqual(
    normalizeConnectError(Object.assign(new Error('nope'), { code: 'SERVER_UNREACHABLE' })),
    { code: 'SERVER_UNREACHABLE', detail: 'nope' },
  )
  assert.deepEqual(
    normalizeConnectError(new Error('OAUTH_DISCOVERY_FAILED')),
    { code: 'OAUTH_DISCOVERY_FAILED', detail: null },
  )
  assert.deepEqual(
    normalizeConnectError(new Error('connect ECONNREFUSED 10.0.0.1:443')),
    { code: 'CONNECTION_FAILED', detail: 'connect ECONNREFUSED 10.0.0.1:443' },
  )
  assert.deepEqual(normalizeConnectError('boom'), { code: 'CONNECTION_FAILED', detail: null })
})

// ─── The flow ───────────────────────────────────────────────────────────────

test('a server needing no sign-in goes straight to connected', () => {
  const state = run([
    { type: 'start' },
    { result: { connectionId: 'conn-1', status: 'connected' }, type: 'server_result' },
  ])
  assert.equal(state.phase, 'connected')
  assert.equal(state.requiresAuthorization, false)
  assert.equal(state.connectionId, 'conn-1')
})

test('a key-based server hands off to the credential path instead of failing', () => {
  const state = run([
    { type: 'start' },
    { result: { connectionId: 'conn-1', status: 'needs_secret' }, type: 'server_result' },
  ])
  assert.equal(state.phase, 'needs_secret')
})

test('a reported sign-in is confirmed by the account, not taken on the message', () => {
  const reported = run([
    { type: 'start' },
    authorize(),
    { opened: true, type: 'launcher_result' },
    { ok: true, type: 'authorization_reported' },
  ])
  assert.equal(reported.phase, 'verifying')
  assert.equal(reported.verifyReason, 'reported')

  const connected = connectReducer(reported, { connected: true, type: 'connection_observed' })
  assert.equal(connected.phase, 'connected')
})

test('a closed window is verified before it is called a cancellation', () => {
  const closed = run([
    { type: 'start' },
    authorize(),
    { opened: true, type: 'launcher_result' },
    { type: 'authorization_closed' },
  ])
  assert.equal(closed.phase, 'verifying')

  // The exchange had landed a moment before the person closed the window.
  const rescued = connectReducer(closed, { connected: true, type: 'connection_observed' })
  assert.equal(rescued.phase, 'connected')
  assert.equal(rescued.error, null)
})

test('why we were verifying decides the sentence when nothing ever arrives', () => {
  const afterClose = run([
    { type: 'start' },
    authorize(),
    { type: 'authorization_closed' },
    { type: 'verification_exhausted' },
  ])
  assert.equal(afterClose.error?.code, 'AUTH_CANCELLED')

  const afterReport = run([
    { type: 'start' },
    authorize(),
    { ok: true, type: 'authorization_reported' },
    { type: 'verification_exhausted' },
  ])
  assert.equal(afterReport.error?.code, 'CONNECTION_FAILED')
})

test('a callback reporting failure is the provider refusing, not a cancellation', () => {
  const state = run([{ type: 'start' }, authorize(), { ok: false, type: 'authorization_reported' }])
  assert.equal(state.phase, 'error')
  assert.equal(state.error?.code, 'AUTH_FAILED')
})

test('the wait admits slowness at 20s and stops claiming to wait at 120s', () => {
  const waiting = run([{ type: 'start' }, authorize()])
  assert.equal(connectShowsSlowProviderNote(waiting), false)

  const slow = connectReducer(waiting, {
    elapsedMs: CONNECT_STILL_WAITING_MS,
    type: 'waited',
  })
  assert.equal(slow.phase, 'awaiting_authorization')
  assert.equal(connectShowsSlowProviderNote(slow), true)

  const expired = connectReducer(slow, {
    elapsedMs: CONNECT_AUTHORIZATION_TIMEOUT_MS,
    type: 'waited',
  })
  assert.equal(expired.phase, 'error')
  assert.equal(expired.error?.code, 'AUTH_EXPIRED')
})

test('a blocked window is a state to render, not a dead end', () => {
  const blocked = run([{ type: 'start' }, authorize(), { opened: false, type: 'launcher_result' }])
  assert.equal(blocked.phase, 'awaiting_authorization')
  assert.equal(blocked.popupBlocked, true)
  assert.equal(blocked.authorizationUrl, 'https://github.com/login/oauth/authorize?x=1')
})

test('late signals from a finished flow cannot repaint it', () => {
  const connected = run([
    { type: 'start' },
    { result: { connectionId: 'conn-1', status: 'connected' }, type: 'server_result' },
  ])
  assert.equal(connectReducer(connected, { opened: false, type: 'launcher_result' }), connected)
  assert.equal(connectReducer(connected, { type: 'authorization_closed' }), connected)
  assert.equal(
    connectReducer(connected, { elapsedMs: CONNECT_AUTHORIZATION_TIMEOUT_MS, type: 'waited' }),
    connected,
  )

  const failedState = run([
    { type: 'start' },
    { code: 'SERVER_UNREACHABLE', detail: null, type: 'failed' },
  ])
  assert.equal(
    connectReducer(failedState, { connected: true, type: 'connection_observed' }),
    failedState,
  )
})

test('a flow the page walked away from resumes as waiting, not as idle', () => {
  const resumed = connectReducer(initialConnectState, {
    authorizationUrl: 'https://idp.example/authorize',
    connectionId: 'conn-9',
    type: 'resume',
    waitedMs: 30_000,
  })
  assert.equal(resumed.phase, 'awaiting_authorization')
  assert.equal(resumed.requiresAuthorization, true)
  assert.equal(resumed.waitedMs, 30_000)
  assert.equal(connectShowsSlowProviderNote(resumed), true)
})

// ─── The step list ──────────────────────────────────────────────────────────

test('the step list names a sign-in only for an app that asked for one', () => {
  const noAuth = run([{ type: 'start' }])
  assert.deepEqual(
    connectSteps(noAuth, 'GitHub').map((step) => [step.id, step.status]),
    [['check', 'active'], ['capabilities', 'pending']],
  )

  const waiting = run([{ type: 'start' }, authorize()])
  assert.deepEqual(
    connectSteps(waiting, 'GitHub').map((step) => [step.id, step.status]),
    [['check', 'done'], ['authorize', 'active'], ['capabilities', 'pending']],
  )
  assert.equal(connectSteps(waiting, 'GitHub')[1]?.label, 'Signing in to GitHub…')

  const verifying = connectReducer(waiting, { ok: true, type: 'authorization_reported' })
  assert.deepEqual(
    connectSteps(verifying, 'GitHub').map((step) => [step.id, step.status]),
    [['check', 'done'], ['authorize', 'done'], ['capabilities', 'active']],
  )
})

test('idle, needs_secret and error render no steps — each has its own copy', () => {
  assert.deepEqual(connectSteps(initialConnectState, 'GitHub'), [])
  const errored = run([{ type: 'start' }, { code: 'SERVER_INVALID', detail: null, type: 'failed' }])
  assert.deepEqual(connectSteps(errored, 'GitHub'), [])
})

// ─── Error copy ─────────────────────────────────────────────────────────────

test('cancelling reads as information and offers the way back', () => {
  const presentation = connectErrorPresentation('AUTH_CANCELLED', { appName: 'GitHub' })
  assert.equal(presentation.tone, 'info')
  assert.equal(presentation.retryLabel, 'Try again')
  assert.match(presentation.message, /^Connection cancelled\./)
})

test('an error whose sentence names another action does not also offer retry', () => {
  const presentation = connectErrorPresentation('CAPABILITY_DISCOVERY_FAILED', {
    appName: 'Linear',
  })
  assert.equal(presentation.retryLabel, null)
  assert.match(presentation.message, /Manage menu/)
  assert.match(presentation.message, /^Linear connected/)
})

test('client approval names the provider action instead of offering a futile retry', () => {
  const presentation = connectErrorPresentation('CLIENT_APPROVAL_REQUIRED', {
    appName: 'Figma MCP Server',
  })
  assert.equal(presentation.retryLabel, null)
  assert.match(presentation.message, /pre-approved sign-in clients/)
  assert.match(presentation.message, /approve Nessie/)
})

test('an unreachable server is the listing, never the named company', () => {
  // "We couldn't reach Jira's server" reported an outage at Atlassian on the
  // strength of a stranger's listing: the store's "Jira" is a community entry
  // pointing at `waystation.ai/jira/mcp`. A catalogue name is the record
  // author's claim, so the sentence blames the listing, not the company.
  const server = connectErrorPresentation('SERVER_UNREACHABLE', {
    appName: 'Acme Docs',
    providerName: 'Okta',
  })
  assert.match(server.message, /the server listed for Acme Docs/)
  assert.doesNotMatch(server.message, /Acme Docs’s server/)

  const auth = connectErrorPresentation('AUTH_FAILED', {
    appName: 'Acme Docs',
    providerName: 'Okta',
  })
  assert.match(auth.message, /^Okta didn’t accept the sign-in\./)

  // With no separate provider the app's own name stands in, so the sentence
  // never says "undefined didn't accept the sign-in".
  const fallback = connectErrorPresentation('AUTH_FAILED', { appName: 'Acme Docs' })
  assert.match(fallback.message, /^Acme Docs didn’t accept the sign-in\./)
})

test('a provider access denial is distinct from a connection outage', () => {
  const presentation = connectErrorPresentation('SERVER_ACCESS_DENIED', { appName: 'Linear' })
  assert.match(presentation.message, /refused access/)
  assert.match(presentation.message, /permissions/)
  assert.doesNotMatch(presentation.message, /reach|saved/)
})

test('every code has a sentence with a next action and a tone', () => {
  const codes = [
    'AUTH_CANCELLED', 'AUTH_EXPIRED', 'AUTH_FAILED', 'SERVER_UNREACHABLE',
    'SERVER_ACCESS_DENIED', 'SERVER_INVALID',
    'MCP_INITIALIZATION_FAILED', 'CAPABILITY_DISCOVERY_FAILED', 'OAUTH_DISCOVERY_FAILED',
    'CLIENT_APPROVAL_REQUIRED', 'CLIENT_REGISTRATION_FAILED', 'CONNECTION_FAILED',
  ] as const
  for (const code of codes) {
    const presentation = connectErrorPresentation(code, { appName: 'GitHub' })
    assert.ok(presentation.message.length > 20, code)
    assert.ok(presentation.tone === 'danger' || presentation.tone === 'info', code)
  }
})

// ─── The pending marker ─────────────────────────────────────────────────────

test('a marker round-trips and is scoped to one app', () => {
  assert.equal(connectMarkerKey('github'), 'nessie.apps.connect.github')
  const now = 1_700_000_000_000
  const raw = serializeConnectMarker({
    authorizationUrl: 'https://idp.example/authorize',
    connectionId: 'conn-1',
    startedAt: now,
  })
  assert.deepEqual(parseConnectMarker(raw, now + 5_000), {
    authorizationUrl: 'https://idp.example/authorize',
    connectionId: 'conn-1',
    startedAt: now,
  })
})

test('a marker older than a live sign-in is discarded, not resumed', () => {
  const now = 1_700_000_000_000
  const raw = serializeConnectMarker({
    authorizationUrl: null,
    connectionId: 'conn-1',
    startedAt: now,
  })
  assert.equal(parseConnectMarker(raw, now + CONNECT_AUTHORIZATION_TIMEOUT_MS), null)
  // A clock that moved backwards is not a fresh marker either.
  assert.equal(parseConnectMarker(raw, now - 1), null)
})

test('a closed-window link cannot reopen expired or clock-invalid OAuth state', () => {
  const startedAt = 1_700_000_000_000
  assert.equal(authorizationLinkIsFresh(startedAt, startedAt + 5_000), true)
  assert.equal(authorizationLinkIsFresh(startedAt, startedAt + CONNECT_AUTHORIZATION_TIMEOUT_MS), false)
  assert.equal(authorizationLinkIsFresh(startedAt, startedAt - 1), false)
  assert.equal(authorizationLinkIsFresh(0, startedAt), false)
})

test('a corrupt or hostile marker never survives to be opened', () => {
  const now = 1_700_000_000_000
  assert.equal(parseConnectMarker(null, now), null)
  assert.equal(parseConnectMarker('{', now), null)
  assert.equal(parseConnectMarker(JSON.stringify({ startedAt: now }), now), null)
  const injected = JSON.stringify({
    authorizationUrl: 'javascript:alert(1)',
    connectionId: 'conn-1',
    startedAt: now,
  })
  assert.equal(parseConnectMarker(injected, now)?.authorizationUrl, null)
})

test('an app that needs the person\'s own client waits for it, with the address to register', () => {
  assert.deepEqual(
    parseAppConnectResponse({ connectionId: 'conn-1', status: 'needs_client',
      redirectUri: 'https://api.nessie.works/api/mcp/oauth/callback' }),
    { connectionId: 'conn-1', redirectUri: 'https://api.nessie.works/api/mcp/oauth/callback', serviceAccount: false,
      status: 'needs_client' },
  )
  // An address that is not http(s) is never offered to copy.
  assert.deepEqual(
    parseAppConnectResponse({ connectionId: 'conn-1', status: 'needs_client', redirectUri: 'javascript:alert(1)' }),
    { connectionId: 'conn-1', redirectUri: null, serviceAccount: false, status: 'needs_client' },
  )
  // A service account has no redirect URI and says so.
  assert.deepEqual(parseAppConnectResponse({ connectionId: 'conn-1', status: 'needs_client', serviceAccount: true }),
    { connectionId: 'conn-1', redirectUri: null, serviceAccount: true, status: 'needs_client' })
  const waiting = run([{ type: 'start' }, { type: 'server_result',
    result: { connectionId: 'conn-1', redirectUri: 'https://api.nessie.works/cb', serviceAccount: false,
      status: 'needs_client' } }])
  assert.equal(waiting.phase, 'needs_client')
  assert.equal(waiting.redirectUri, 'https://api.nessie.works/cb')
  assert.deepEqual(connectSteps(waiting, 'ServiceNow'), [])
  // Saving the client starts the sign-in like any other step.
  assert.equal(run([{ type: 'start' }, authorize()], waiting).phase, 'awaiting_authorization')
})

