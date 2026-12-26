import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AuthSessionApiError,
  type AuthSessionState,
  type SessionPayload,
} from '@nessie/client-core'
import { completeExternalAuthCallback } from '../src/lib/external-auth-completion.js'
import { complete, envelope, payload, seedPending } from './support/external-auth-completion-fixture.js'
import {
  beginExternalAuth,
  clearPendingExternalAuth,
  readPendingExternalAuth,
} from '../src/lib/pkce.js'

test('stale callback is ignored without exchanging', async () => {
  let calls = 0
  const result = await complete({
    callback: envelope('code', null).callback,
    login: async () => { calls += 1 },
  })
  assert.deepEqual(result, {
    claimed: false,
    messageKey: 'expired',
    outcome: 'ignored',
    returnPath: '/login',
  })
  assert.equal(calls, 0)
})

test('mismatched state preserves a newer target intent', async () => {
  await seedPending({
    returnPath: '/projects',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  const pending = readPendingExternalAuth()
  const result = await complete({ callback: envelope('code', 'stale').callback })
  assert.equal(result.outcome, 'state-mismatch')
  assert.deepEqual(readPendingExternalAuth(), pending)
})

test('code callback with missing state is rejected without consuming pending auth', async () => {
  await seedPending({ returnPath: '/projects' })
  const pending = readPendingExternalAuth()
  let logins = 0
  const result = await complete({
    callback: envelope('code', null).callback,
    login: async () => { logins += 1 },
  })
  assert.equal(result.outcome, 'state-mismatch')
  assert.equal(logins, 0)
  assert.deepEqual(readPendingExternalAuth(), pending)
})

test('cancelled callback without state still clears the pending flow', async () => {
  await seedPending({ returnPath: '/projects' })
  const result = await complete({ callback: { kind: 'cancelled', state: null } })
  assert.equal(result.outcome, 'cancelled')
  assert.equal(readPendingExternalAuth(), null)
})

test('ordinary callback uses login and returns the clean login landing', async () => {
  const state = await seedPending({})
  let logins = 0
  const result = await complete({
    callback: envelope('code', state).callback,
    login: async () => { logins += 1 },
  })
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
  assert.equal(logins, 1)
})

const TENANT_RETURN = 'https://acme.nessie.example/design/channels'
const HANDOFF = 'https://acme.nessie.example/design/channels#nessie-handoff=proof'

test('a sign-in from a team address asks for its handoff and leaves straight for it', async () => {
  const state = await seedPending({})
  const sent: Record<string, unknown>[] = []
  const result = await complete({
    browserHandoffTarget: TENANT_RETURN,
    callback: envelope('code', state).callback,
    login: async (value) => {
      sent.push(value)
      return { ...payload(), tenantHandoff: { url: HANDOFF } } as SessionPayload
    },
  })
  assert.deepEqual(sent.map((value) => value.browserHandoff), [{ targetUrl: TENANT_RETURN }])
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels', tenantHandoffUrl: HANDOFF })
})

test('an exchange without a usable handoff keeps the existing leaving path', async () => {
  for (const tenantHandoff of [undefined, { url: 'https://elsewhere.example/#nessie-handoff=proof' },
    { url: 'http://acme.nessie.example/#nessie-handoff=proof' }, { url: 'https://acme.nessie.example/design' }]) {
    const state = await seedPending({})
    const result = await complete({
      browserHandoffTarget: TENANT_RETURN,
      callback: envelope('code', state).callback,
      login: async () => ({ ...payload(), ...(tenantHandoff ? { tenantHandoff } : {}) }) as SessionPayload,
    })
    assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
  }
})

test('a sign-in without a validated return asks for no handoff', async () => {
  const state = await seedPending({})
  const sent: Record<string, unknown>[] = []
  await complete({ callback: envelope('code', state).callback, login: async (value) => { sent.push(value) } })
  assert.equal('browserHandoff' in (sent[0] ?? {}), false)
})

test('a targeted reauthorization carries the return into its guarded exchange', async () => {
  const state = await seedPending({ targetTeam: { organizationId: 'org', teamId: 'team' } })
  const sent: Record<string, unknown>[] = []
  const result = await complete({
    browserHandoffTarget: TENANT_RETURN,
    callback: envelope('code', state).callback,
    recovery: async (value) => {
      sent.push(value)
      return { ...payload(), tenantHandoff: { url: HANDOFF } } as SessionPayload
    },
  })
  assert.deepEqual(sent[0]?.browserHandoff, { targetUrl: TENANT_RETURN })
  assert.equal(result.outcome === 'completed' ? result.tenantHandoffUrl : null, HANDOFF)
})

test('an added account never carries the previous team address', async () => {
  const state = await seedPending({ addAccount: true })
  const sent: Record<string, unknown>[] = []
  const result = await complete({
    addAccount: async (value) => { sent.push(value) },
    browserHandoffTarget: TENANT_RETURN,
    callback: envelope('code', state).callback,
  })
  assert.equal('browserHandoff' in (sent[0] ?? {}), false)
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
})

test('a completed switch lands on the home every team has', async () => {
  const state = await seedPending({
    returnPath: '/channels/chan-from-old-team',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  const result = await complete({ callback: envelope('code', state).callback })
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
})

test('a founded organisation lands on the arrival its launcher named', async () => {
  const state = await seedPending({
    returnPath: '/channels/chan-from-old-team',
    successPath: '/admin/billing?billing_region=unset',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  const result = await complete({ callback: envelope('code', state).callback })
  assert.deepEqual(result, {
    claimed: true, outcome: 'completed', returnPath: '/admin/billing?billing_region=unset',
  })
})

test('a named arrival is still held to the in-app path rules', async () => {
  const state = await seedPending({
    returnPath: '/channels/chan-from-old-team',
    successPath: '//evil.example',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  const result = await complete({ callback: envelope('code', state).callback })
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
})

test('a named arrival does not change where a cancelled flow returns', async () => {
  const state = await seedPending({
    returnPath: '/channels/chan-from-old-team',
    successPath: '/admin/billing?billing_region=unset',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  const result = await complete({ callback: { kind: 'cancelled', state } })
  assert.equal(
    result.outcome === 'cancelled' ? result.returnPath : null,
    '/channels/chan-from-old-team',
  )
})

test('a plain re-login still honours its own landing route', async () => {
  const state = await seedPending({ returnPath: '/projects/p1' })
  const result = await complete({ callback: envelope('code', state).callback })
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/projects/p1' })
})

test('target recovery waits for source restoration and never calls login', async () => {
  const state = await seedPending({
    returnPath: '/channels/chan-a',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  let resolveReady: ((state: AuthSessionState) => void) | undefined
  const ready = new Promise<AuthSessionState>((resolve) => { resolveReady = resolve })
  const events: string[] = []
  const completion = complete({
    callback: envelope('code', state).callback,
    login: async () => { events.push('login') },
    ready: () => ready,
    recovery: async () => {
      events.push('recovery')
      return payload()
    },
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(events, [])
  resolveReady?.('authenticated')
  assert.deepEqual(await completion, {
    claimed: true,
    outcome: 'completed',
    returnPath: '/channels',
  })
  assert.deepEqual(events, ['recovery'])
})

test('unauthenticated source fails targeted recovery without ordinary login', async () => {
  const state = await seedPending({
    returnPath: '/projects',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  let calls = 0
  const result = await complete({
    callback: envelope('code', state).callback,
    login: async () => { calls += 1 },
    ready: async () => 'unauthenticated',
    recovery: async () => {
      calls += 1
      return payload()
    },
  })
  assert.equal(result.outcome, 'failed')
  assert.equal(calls, 0)
})

test('target cancellation and provider error preserve the stored route', async () => {
  for (const callback of [
    { kind: 'cancelled' as const, state: null },
    { error: 'server_error', kind: 'provider-error' as const, state: null },
  ]) {
    await seedPending({
      returnPath: '/knowledge-base',
      targetTeam: { organizationId: 'org', teamId: 'team' },
    })
    let exchanges = 0
    const result = await complete({
      callback,
      login: async () => { exchanges += 1 },
      recovery: async () => {
        exchanges += 1
        return payload()
      },
    })
    // Nothing changed, so the person stays exactly where they were standing.
    assert.equal(result.returnPath, '/knowledge-base')
    assert.equal(exchanges, 0)
    assert.equal(readPendingExternalAuth(), null)
  }
})

test('a failed targeted exchange returns to the originating route', async () => {
  const state = await seedPending({
    returnPath: '/channels/chan-a/threads/t-1',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  const result = await complete({
    callback: envelope('code', state).callback,
    recovery: async () => { throw new Error('upstream refused') },
  })
  assert.equal(result.outcome, 'failed')
  assert.equal(
    result.outcome === 'failed' ? result.returnPath : null,
    '/channels/chan-a/threads/t-1',
  )
})

test('exchange errors are bounded and unsafe return paths fall back safely', async () => {
  const state = await seedPending({
    returnPath: '//evil.example',
    targetTeam: { organizationId: 'org', teamId: 'team' },
  })
  const result = await complete({
    callback: envelope('code', state).callback,
    recovery: async () => { throw new Error('secret upstream diagnostic') },
  })
  assert.equal(result.outcome, 'failed')
  if (result.outcome === 'failed') {
    assert.equal(result.messageKey, 'failed')
    assert.equal(result.returnPath, '/channels')
  }
})

test('an added account signs in beside the current one and opens at its own home', async () => {
  const state = await seedPending({ addAccount: true, returnPath: '/channels/chan-of-current-account' })
  const events: string[] = []
  const result = await complete({
    addAccount: async () => { events.push('add') },
    callback: envelope('code', state).callback,
    login: async () => { events.push('login') },
  })
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
  assert.deepEqual(events, ['add'])
  assert.equal(readPendingExternalAuth(), null)
})

test('a cancelled or failed added account leaves the current account where it was', async () => {
  const cancelledState = await seedPending({ addAccount: true, returnPath: '/projects/p1' })
  assert.deepEqual(await complete({ callback: { kind: 'cancelled', state: cancelledState } }), {
    claimed: true,
    messageKey: 'cancelled',
    outcome: 'cancelled',
    returnPath: '/projects/p1',
  })

  const failedState = await seedPending({ addAccount: true, returnPath: '/projects/p1' })
  assert.deepEqual(await complete({
    addAccount: async () => { throw new Error('exchange refused') },
    callback: envelope('code', failedState).callback,
  }), {
    claimed: true,
    messageKey: 'failed',
    outcome: 'failed',
    returnPath: '/projects/p1',
  })
})

for (const [code, messageKey] of [
  ['SERVICE_ACCESS_UNAVAILABLE', 'serviceAccessUnavailable'],
  ['SERVICE_ACCESS_DENIED', 'serviceAccessDenied'],
] as const) {
  test(`a verified sign-in reports ${code} without blaming credentials`, async () => {
    const state = await seedPending({})
    const result = await complete({
      callback: envelope('code', state).callback,
      login: async () => { throw new AuthSessionApiError('private diagnostic', code, 503) },
    })
    assert.equal(result.outcome, 'failed')
    if (result.outcome === 'failed') assert.equal(result.messageKey, messageKey)
    assert.equal(readPendingExternalAuth(), null)
  })
}


test('callback preserves the organization bound into the authorize config URL', async () => {
  const state = await seedPending({ organizationId: 'org-acme' })
  let exchanged: unknown
  const result = await completeExternalAuthCallback({
    addAccount: async () => undefined,
    envelope: envelope('code', state),
    login: async (input) => { exchanged = input },
    recoveryExchange: async () => payload(),
    waitForSessionReady: async () => 'authenticated',
  })
  assert.equal(result.outcome, 'completed')
  assert.equal((exchanged as { organizationId: string }).organizationId, 'org-acme')
})


test('target launch without its source account fails before reserving state or requesting authorization', async () => {
  let requests = 0
  globalThis.fetch = async () => { requests += 1; throw new Error('must not request') }
  await assert.rejects(async () => beginExternalAuth({
    origin: 'https://nessie.works', providerId: 'uoa', redirectUri: 'https://nessie.works/login',
    theme: 'light', targetTeam: { organizationId: 'org', teamId: 'team' },
  }), /source UOA account/)
  assert.equal(requests, 0)
  assert.equal(readPendingExternalAuth(), null)
})

test('target completion forwards the launch account reference rather than deriving it from ambient state', async () => {
  const state = await seedPending({ targetTeam: { organizationId: 'org', teamId: 'team' } })
  let source: string | undefined
  const result = await completeExternalAuthCallback({
    addAccount: async () => assert.fail('must not add an account'),
    envelope: envelope('code', state),
    login: async () => assert.fail('must not perform ordinary login'),
    recoveryExchange: async (_input, _target, sourceUserId) => { source = sourceUserId; return payload() },
    waitForSessionReady: async () => 'authenticated',
  })
  assert.equal(result.outcome, 'completed')
  assert.equal(source, 'user-a')
})


test('replacement during source restoration keeps the newer attempt and does not exchange the old code', async () => {
  const state = await seedPending({ targetTeam: { organizationId: 'org', teamId: 'team' } })
  let release: ((state: AuthSessionState) => void) | undefined
  const restored = new Promise<AuthSessionState>(resolve => { release = resolve })
  let recoveries = 0
  const completing = complete({ callback: envelope('old-code', state).callback, ready: () => restored,
    recovery: async () => { recoveries += 1; return payload() } })
  await new Promise(resolve => setImmediate(resolve))
  clearPendingExternalAuth()
  await seedPending({ targetTeam: { organizationId: 'org', teamId: 'new-team' } })
  const newer = readPendingExternalAuth()
  release?.('authenticated')
  const result = await completing
  assert.equal(result.claimed, false)
  assert.equal(recoveries, 0)
  assert.deepEqual(readPendingExternalAuth(), newer)
})

const TEAM_DOMAIN = 'nessie.example'
const ACTIVE_HANDOFF = 'https://acme.nessie.example/design/channels#nessie-handoff=proof'
const answering = (url: string | undefined): SessionPayload =>
  ({ ...payload(), ...(url === undefined ? {} : { tenantHandoff: { url } }) })

test('a sign-in on the shared entry asks for the address of the team it signs into and leaves for it', async () => {
  const state = await seedPending({})
  const sent: Record<string, unknown>[] = []
  const result = await complete({
    sharedEntryTeamDomain: TEAM_DOMAIN,
    callback: envelope('code', state).callback,
    login: async (value) => {
      sent.push(value)
      return answering(ACTIVE_HANDOFF)
    },
  })
  assert.deepEqual(sent.map((value) => [value.activeTeamHandoff, value.browserHandoff]), [[true, undefined]])
  assert.deepEqual(result,
    { claimed: true, outcome: 'completed', returnPath: '/channels', tenantHandoffUrl: ACTIVE_HANDOFF })
})

test('a named team address wins over the shared entry', async () => {
  const state = await seedPending({})
  const sent: Record<string, unknown>[] = []
  const result = await complete({
    sharedEntryTeamDomain: TEAM_DOMAIN,
    browserHandoffTarget: TENANT_RETURN,
    callback: envelope('code', state).callback,
    login: async (value) => {
      sent.push(value)
      return answering(HANDOFF)
    },
  })
  assert.deepEqual(sent.map((value) => [value.activeTeamHandoff, value.browserHandoff]),
    [[undefined, { targetUrl: TENANT_RETURN }]])
  assert.equal(result.outcome === 'completed' ? result.tenantHandoffUrl : null, HANDOFF)
})

test('the active team is asked for only by a plain sign-in that lands on the team landing', async () => {
  // A local install or a native shell is not the shared entry.
  for (const sharedEntryTeamDomain of [null, undefined, '']) {
    const state = await seedPending({})
    const sent: Record<string, unknown>[] = []
    const result = await complete({
      ...(sharedEntryTeamDomain === undefined ? {} : { sharedEntryTeamDomain }),
      callback: envelope('code', state).callback,
      login: async (value) => { sent.push(value); return answering(ACTIVE_HANDOFF) },
    })
    assert.equal(sent[0]?.activeTeamHandoff, undefined)
    assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' },
      'an unrequested handoff is never followed')
  }
  // Any other arrival is routed on this origin first.
  for (const pending of [{ returnPath: '/settings/security' }, { successPath: '/billing/region' }]) {
    const state = await seedPending(pending)
    const sent: Record<string, unknown>[] = []
    const result = await complete({
      sharedEntryTeamDomain: TEAM_DOMAIN,
      callback: envelope('code', state).callback,
      login: async (value) => { sent.push(value); return answering(ACTIVE_HANDOFF) },
    })
    assert.equal(sent[0]?.activeTeamHandoff, undefined, JSON.stringify(pending))
    assert.equal(result.outcome === 'completed' ? result.tenantHandoffUrl : 'none', undefined)
  }
})

test('an added account never asks for a team address', async () => {
  const state = await seedPending({ addAccount: true })
  const sent: Record<string, unknown>[] = []
  const result = await complete({
    sharedEntryTeamDomain: TEAM_DOMAIN,
    browserHandoffTarget: TENANT_RETURN,
    callback: envelope('code', state).callback,
    addAccount: async (value) => { sent.push(value) },
  })
  assert.deepEqual(sent.map((value) => [value.activeTeamHandoff, value.browserHandoff]), [[undefined, undefined]])
  assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' })
})

test('a team reauthorisation on the shared entry asks for the active team too', async () => {
  const state = await seedPending({ targetTeam: { organizationId: 'org', teamId: 'design' } })
  const sent: Record<string, unknown>[] = []
  const result = await complete({
    sharedEntryTeamDomain: TEAM_DOMAIN,
    callback: envelope('code', state).callback,
    recovery: async (value) => { sent.push(value); return answering(ACTIVE_HANDOFF) },
  })
  assert.equal(sent[0]?.activeTeamHandoff, true)
  assert.equal(result.outcome === 'completed' ? result.tenantHandoffUrl : null, ACTIVE_HANDOFF)
})

test('an answer the browser may not follow keeps the sign-in on this origin', async () => {
  for (const url of [
    undefined,
    // Not a handoff at all.
    'http://acme.nessie.example/design/channels#nessie-handoff=proof',
    'https://acme.nessie.example/design/channels',
    'not a url',
    // A host that is not under this deployment's team domain: whole labels only.
    'https://acme.elsewhere.example/design/channels#nessie-handoff=proof',
    'https://evil-nessie.example/design/channels#nessie-handoff=proof',
    'https://nessie.example.attacker.test/design/channels#nessie-handoff=proof',
    'https://nessie.example/design/channels#nessie-handoff=proof',
  ]) {
    const state = await seedPending({})
    const result = await complete({
      sharedEntryTeamDomain: TEAM_DOMAIN,
      callback: envelope('code', state).callback,
      login: async () => answering(url),
    })
    assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: '/channels' }, String(url))
  }
})

test('the team domain is matched without regard to case or stray dots', async () => {
  for (const sharedEntryTeamDomain of ['Nessie.Example', '.nessie.example.']) {
    const state = await seedPending({})
    const result = await complete({
      sharedEntryTeamDomain,
      callback: envelope('code', state).callback,
      login: async () => answering('https://ACME.nessie.example/design/channels#nessie-handoff=proof'),
    })
    assert.equal(result.outcome === 'completed' ? result.tenantHandoffUrl : null,
      'https://acme.nessie.example/design/channels#nessie-handoff=proof', sharedEntryTeamDomain)
  }
})
