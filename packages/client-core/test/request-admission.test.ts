import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, createApiClient } from '../src/api-client.js'
import { AuthSessionApiError, createAuthSessionApi, type SessionPayload } from '../src/auth-session.js'
import {
  createAdmissionRecovery,
  type AdmissionRefusal,
  type AdmissionRefusalCode,
} from '../src/request-admission.js'
import { createSessionMutationCoordinator } from '../src/session-mutation-coordinator.js'

const API = 'https://api.nessie.works'

const sessionPayload = (token: string): SessionPayload => ({
  me: {} as SessionPayload['me'],
  token,
})

const refusal = (code: string, status = 403): Response =>
  Response.json({ error: { code, message: `refused: ${code}` } }, { status })

const bearerOf = (init?: RequestInit): string | null =>
  new Headers(init?.headers).get('authorization')?.replace(/^Bearer /u, '') ?? null

const withMockFetch = async (mock: typeof fetch, run: () => Promise<void>): Promise<void> => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = mock
  try {
    await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

/**
 * The host's side of the rule, wired the way the admin wires it: the
 * coordinator's own refresh renews and applies, and a final refusal records
 * its code and ends the session.
 */
const createHost = (
  refresh: () => Promise<SessionPayload | null>,
  initialToken: string | null = 'stale-epoch',
) => {
  const applied: string[] = []
  const refused: AdmissionRefusal[] = []
  let currentToken: string | null = initialToken
  let refreshCalls = 0
  let clears = 0
  const coordinator = createSessionMutationCoordinator({
    applySession: (payload) => { applied.push(payload.token); currentToken = payload.token },
    clearSession: () => { clears += 1; currentToken = null },
    refresh: () => { refreshCalls += 1; return refresh() },
  })
  const recover = createAdmissionRecovery({
    current: () => ({ renewable: true, token: currentToken }),
    refuse: (value) => {
      refused.push(value)
      if (currentToken === value.token) { clears += 1; currentToken = null }
    },
    renew: () => coordinator.refresh(),
  })
  return {
    applied,
    clears: () => clears,
    currentToken: () => currentToken,
    recover,
    refreshCalls: () => refreshCalls,
    refused,
  }
}

test('a UOA refusal renews once through the coordinator and retries with the renewed bearer', async () => {
  const host = createHost(async () => sessionPayload('rebound'))
  const bearers: Array<string | null> = []
  await withMockFetch(async (_input, init) => {
    bearers.push(bearerOf(init))
    return bearerOf(init) === 'rebound'
      ? Response.json({ data: { remainingCredits: 9 } })
      : refusal('UOA_ACCESS_REVOKED')
  }, async () => {
    const client = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
    assert.deepEqual(await client.get('/api/v1/billing-platform/billing/credits'), { remainingCredits: 9 })
  })
  assert.deepEqual(bearers, ['stale-epoch', 'rebound'])
  assert.equal(host.refreshCalls(), 1)
  assert.deepEqual(host.applied, ['rebound'])
  assert.deepEqual(host.refused, [])
})

test('every call refused at once joins one renewal of the single-use refresh cookie', async () => {
  let releaseRefresh: ((payload: SessionPayload) => void) | undefined
  const heldRefresh = new Promise<SessionPayload>((resolve) => { releaseRefresh = resolve })
  const host = createHost(() => heldRefresh)
  const paths = ['/api/auth/me', '/api/v1/messaging/channels', '/api/v1/agents', '/api/v1/identity/presence/heartbeat']
  let refusals = 0
  await withMockFetch(async (_input, init) => {
    if (bearerOf(init) === 'rebound') return Response.json({ data: { ok: true } })
    refusals += 1
    // Hold the renewal until every call has been refused, so they overlap.
    if (refusals === paths.length) setTimeout(() => releaseRefresh?.(sessionPayload('rebound')), 0)
    return refusal('UOA_ACCESS_REVOKED')
  }, async () => {
    const client = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
    const results = await Promise.all(paths.map((path) => client.get(path)))
    assert.deepEqual(results, paths.map(() => ({ ok: true })))
  })
  assert.equal(host.refreshCalls(), 1)
  assert.deepEqual(host.refused, [])
})

test('a renewed bearer that is refused again is final: no second renewal, no endless retry', async () => {
  const host = createHost(async () => sessionPayload('rebound'))
  const bearers: Array<string | null> = []
  await withMockFetch(async (_input, init) => {
    bearers.push(bearerOf(init))
    return refusal('UOA_ACCESS_REVOKED')
  }, async () => {
    const client = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
    await assert.rejects(
      client.get('/api/v1/messaging/channels'),
      (error: unknown) => error instanceof ApiClientError && error.code === 'UOA_ACCESS_REVOKED',
    )
  })
  assert.deepEqual(bearers, ['stale-epoch', 'rebound'])
  assert.equal(host.refreshCalls(), 1)
  assert.deepEqual(host.refused, [{ code: 'UOA_ACCESS_REVOKED', token: 'rebound' }])
  assert.equal(host.currentToken(), null, 'the refused session has ended')
})

test('once the API admits the renewed bearer, a later refusal of it is a new one and renews again', async () => {
  let renewals = 0
  const host = createHost(async () => sessionPayload(`rebound-${++renewals}`))
  let refusing = true
  await withMockFetch(async (_input, init) => {
    if (refusing && bearerOf(init) === 'stale-epoch') return refusal('UOA_ACCESS_REVOKED')
    if (!refusing && bearerOf(init) === 'rebound-1') return refusal('UOA_ACCESS_REVOKED')
    return Response.json({ data: { ok: true } })
  }, async () => {
    const client = createApiClient({ admission: host.recover, baseUrl: API, token: 'stale-epoch' })
    assert.deepEqual(await client.get('/api/v1/messaging/channels'), { ok: true })
    // Minutes later UnlikeOtherAI's epoch moves again under the admitted bearer.
    refusing = false
    const later = createApiClient({ admission: host.recover, baseUrl: API, token: 'rebound-1' })
    assert.deepEqual(await later.get('/api/v1/agents'), { ok: true })
  })
  assert.equal(host.refreshCalls(), 2)
  assert.deepEqual(host.applied, ['rebound-1', 'rebound-2'])
  assert.deepEqual(host.refused, [])
})

test('a call refused after the renewal landed retries once with the current bearer and renews nothing', async () => {
  const host = createHost(async () => sessionPayload('rebound'))
  const bearers: Array<string | null> = []
  await withMockFetch(async (_input, init) => {
    bearers.push(bearerOf(init))
    return bearerOf(init) === 'rebound'
      ? Response.json({ data: { ok: true } })
      : refusal('UOA_ACCESS_REVOKED')
  }, async () => {
    const client = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
    assert.deepEqual(await client.get('/api/v1/messaging/channels'), { ok: true })
    // A request the old client had in flight answers after the renewal.
    const lateClient = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
    assert.deepEqual(await lateClient.get('/api/v1/agents'), { ok: true })
  })
  assert.deepEqual(bearers, ['stale-epoch', 'rebound', 'stale-epoch', 'rebound'])
  assert.equal(host.refreshCalls(), 1)
  assert.deepEqual(host.refused, [])
})

test('delayed refusals on one client remain tied to the bearer each request sent', async () => {
  const host = createHost(async () => sessionPayload('rebound'))
  let releaseLate!: () => void
  let releaseFirst!: () => void
  let successorSent!: () => void
  const lateHeld = new Promise<void>((resolve) => { releaseLate = resolve })
  const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve })
  const successorStarted = new Promise<void>((resolve) => { successorSent = resolve })
  await withMockFetch(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (bearerOf(init) === 'stale-epoch') {
      if (path === '/api/late') await lateHeld
      return refusal('UOA_ACCESS_REVOKED')
    }
    if (path === '/api/first') { successorSent(); await firstHeld }
    return Response.json({ data: { ok: true } })
  }, async () => {
    const client = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
    const late = client.get('/api/late')
    const first = client.get('/api/first')
    const settled = Promise.allSettled([first, late])
    await successorStarted
    releaseLate()
    await late.catch(() => undefined)
    releaseFirst()
    assert.deepEqual(await settled, [
      { status: 'fulfilled', value: { ok: true } }, { status: 'fulfilled', value: { ok: true } },
    ])
  })
  assert.equal(host.refreshCalls(), 1)
  assert.equal(host.clears(), 0, 'an old response cannot end the healthy successor')
  assert.deepEqual(host.refused, [])
})

test('a delayed old-bearer success cannot admit a refused successor on the same client', async () => {
  const host = createHost(async () => sessionPayload('rebound'))
  let releaseOld!: () => void
  let releaseRefusal!: () => void
  let successorSent!: () => void
  const oldHeld = new Promise<void>((resolve) => { releaseOld = resolve })
  const refusalHeld = new Promise<void>((resolve) => { releaseRefusal = resolve })
  const successorStarted = new Promise<void>((resolve) => { successorSent = resolve })
  await withMockFetch(async (input, init) => {
    if (new URL(String(input)).pathname === '/api/old-success') {
      await oldHeld
      return Response.json({ data: { ok: true } })
    }
    if (bearerOf(init) === 'rebound') { successorSent(); await refusalHeld }
    return refusal('UOA_ACCESS_REVOKED')
  }, async () => {
    const client = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
    const old = client.get('/api/old-success')
    const denied = client.get('/api/denied')
    const settled = Promise.allSettled([old, denied])
    await successorStarted
    releaseOld()
    await old
    releaseRefusal()
    const results = await settled
    assert.equal(results[1]!.status, 'rejected')
  })
  assert.equal(host.refreshCalls(), 1, 'a genuinely refused successor is final until it is admitted')
  assert.equal(host.currentToken(), null)
  assert.deepEqual(host.refused, [{ code: 'UOA_ACCESS_REVOKED', token: 'rebound' }])
})

test('a late refusal after the session ended hands nothing to retry', async () => {
  const host = createHost(async () => null)
  assert.equal(await host.recover.refused({ code: 'UOA_ACCESS_REVOKED', token: 'stale-epoch' }), null)
  assert.equal(await host.recover.refused({ code: 'UOA_ACCESS_REVOKED', token: 'stale-epoch' }), null)
  assert.equal(host.refreshCalls(), 1, 'the ended session is not renewed again')
  assert.equal(host.refused.length, 1)
})

for (const code of ['ACCOUNT_DEACTIVATED', 'ORGANIZATION_MEMBERSHIP_REQUIRED'] as const) {
  test(`${code} is told, never renewed: a renewal would ask the same membership`, async () => {
    const host = createHost(async () => assert.fail('a membership refusal must not consume the refresh cookie'))
    let requests = 0
    await withMockFetch(async () => {
      requests += 1
      return refusal(code)
    }, async () => {
      const client = createApiClient({ baseUrl: API, admission: host.recover, token: 'stale-epoch' })
      await assert.rejects(
        client.get('/api/v1/messaging/channels'),
        (error: unknown) => error instanceof ApiClientError && error.code === code && error.status === 403,
      )
    })
    assert.equal(requests, 1)
    assert.equal(host.refreshCalls(), 0)
    assert.deepEqual(host.refused, [{ code, token: 'stale-epoch' }])
    assert.equal(host.currentToken(), null)
  })
}

test('a renewal the server refuses ends the session once and still reports why', async () => {
  const host = createHost(async () => null)
  assert.equal(await host.recover.refused({ code: 'UOA_ACCESS_REVOKED', token: 'stale-epoch' }), null)
  assert.equal(host.refreshCalls(), 1)
  assert.equal(host.clears(), 1)
  assert.deepEqual(host.refused, [{ code: 'UOA_ACCESS_REVOKED', token: 'stale-epoch' }])
})

test('an outage during the renewal leaves the session alone for the next call to retry', async () => {
  let attempts = 0
  const host = createHost(async () => {
    attempts += 1
    if (attempts === 1) throw new Error('UnlikeOtherAI session renewal is temporarily unavailable')
    return sessionPayload('rebound')
  })
  await assert.rejects(
    host.recover.refused({ code: 'UOA_ACCESS_REVOKED', token: 'stale-epoch' }),
    /temporarily unavailable/,
  )
  assert.equal(host.clears(), 0)
  assert.deepEqual(host.refused, [])
  assert.equal(await host.recover.refused({ code: 'UOA_ACCESS_REVOKED', token: 'stale-epoch' }), 'rebound')
  assert.equal(host.refreshCalls(), 2)
})

test('a signed-out tab renews nothing for a refusal', async () => {
  const host = createHost(async () => assert.fail('nothing to renew'), null)
  assert.equal(await host.recover.refused({ code: 'UOA_ACCESS_REVOKED', token: null }), null)
  assert.equal(host.refreshCalls(), 0)
  assert.deepEqual(host.refused, [{ code: 'UOA_ACCESS_REVOKED', token: null }])
})

test('a 403 that does not refuse the bearer is an ordinary error and never reaches recovery', async () => {
  for (const code of ['ORIGIN_FORBIDDEN', 'FORBIDDEN', 'INTERACTION_REQUIRED']) {
    let recoveries = 0
    await withMockFetch(async () => refusal(code), async () => {
      const client = createApiClient({
        baseUrl: API,
        admission: { admitted: () => undefined, refused: async () => { recoveries += 1; return 'renewed' } },
        token: 'valid',
      })
      await assert.rejects(client.get('/api/v1/tasks/projects'), (error: unknown) =>
        error instanceof ApiClientError && error.code === code)
    })
    assert.equal(recoveries, 0, code)
  }
  // An admission code on a non-403 status is not the admission answer either.
  let recoveries = 0
  await withMockFetch(async () => refusal('UOA_ACCESS_REVOKED', 409), async () => {
    const client = createApiClient({
      baseUrl: API,
      admission: { admitted: () => undefined, refused: async () => { recoveries += 1; return 'renewed' } },
      token: 'valid',
    })
    await assert.rejects(client.get('/api/v1/tasks/projects'), /refused/)
  })
  assert.equal(recoveries, 0)
})

test('a client without admission recovery still surfaces the refusal with its code', async () => {
  await withMockFetch(async () => refusal('ACCOUNT_DEACTIVATED'), async () => {
    const client = createApiClient({ baseUrl: API, onUnauthorized: async () => 'renewed', token: 't' })
    await assert.rejects(client.get('/api/v1/messaging/channels'), (error: unknown) =>
      error instanceof ApiClientError && error.code === 'ACCOUNT_DEACTIVATED')
  })
})

test('the session read names an admission refusal instead of throwing into a retry loop', async () => {
  const codes: AdmissionRefusalCode[] = [
    'UOA_ACCESS_REVOKED',
    'UOA_SELECTED_TEAM_REQUIRED',
    'ACCOUNT_DEACTIVATED',
    'ORGANIZATION_MEMBERSHIP_REQUIRED',
  ]
  for (const code of codes) {
    await withMockFetch(async () => refusal(code), async () => {
      assert.deepEqual(
        await createAuthSessionApi(API).fetchSession('bearer'),
        { code, kind: 'refused' },
      )
    })
  }
})

test('a selected-team refusal renews once without treating the source identity as revoked', async () => {
  const host = createHost(async () => sessionPayload('source-A'))
  assert.equal(await host.recover.refused({ code: 'UOA_SELECTED_TEAM_REQUIRED', token: 'stale-epoch' }), 'source-A')
  assert.equal(host.refreshCalls(), 1)
  assert.equal(host.clears(), 0)
  assert.equal(await host.recover.refused({ code: 'UOA_SELECTED_TEAM_REQUIRED', token: 'source-A' }), null)
  assert.equal(host.refreshCalls(), 1, 'a rejected unadmitted successor never loops renewal')
})

test('Me preserves the precise selected-context renewal reason without a normal Me payload', async () => {
  await withMockFetch(async () => refusal('REFRESH_REAUTH_REQUIRED', 401), async () => {
    assert.deepEqual(await createAuthSessionApi(API).fetchSession('B'),
      { kind: 'unauthenticated', code: 'REFRESH_REAUTH_REQUIRED' })
  })
})

test('the session read still throws an outage and an unrelated 403, so restoration retries them', async () => {
  for (const [code, status] of [['UOA_AUTHORIZATION_UNAVAILABLE', 503], ['ORIGIN_FORBIDDEN', 403]] as const) {
    await withMockFetch(async () => refusal(code, status), async () => {
      await assert.rejects(
        createAuthSessionApi(API).fetchSession('bearer'),
        (error: unknown) => error instanceof AuthSessionApiError && error.code === code && error.status === status,
      )
    })
  }
})
