import assert from 'node:assert/strict'
import test from 'node:test'

import type { MeResponse } from '@nessie/schemas'
import { clearStoredToken, storeAccountSlot, storeToken } from '../src/lib/storage'
import { blockAmbientRefresh } from '../src/providers/ambient-refresh-gate'
import { readStartupSession, resolveStartupSession } from '../src/providers/session-startup'
import {
  forgetSessionSnapshot, readSessionSnapshot, rememberSessionSnapshot,
} from '../src/lib/session-snapshot-storage'
import { readTenantTeamAnswer, rememberTenantTeamAnswer } from '../src/lib/tenant-team-storage'
import { accessTokenTiming } from '../src/lib/access-token-timing'

const SLOT = '0123456789abcdef'
const OTHER_SLOT = 'fedcba9876543210'
const ORIGIN = 'https://acme.nessie.works'

const bearer = (secondsLeft: number, sub = 'user'): string => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + secondsLeft
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp, sub })}.signature`
}

const me = (overrides: Partial<MeResponse['user']> = {}): MeResponse => ({
  auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: {
    bootstrapMode: false,
    organizationId: '11111111-1111-4111-8111-111111111111' as MeResponse['context']['organizationId'],
    projectId: '22222222-2222-4222-8222-222222222222' as MeResponse['context']['projectId'],
    teamId: '33333333-3333-4333-8333-333333333333' as MeResponse['context']['teamId'],
    teamInterface: 'work',
    supervised: false,
    ageBand: null,
  },
  memberships: [],
  session: { issuedAt: '2026-11-03T00:00:00.000Z', sessionId: 'session-1' },
  user: {
    displayName: 'Ada', email: 'ada@example.com',
    id: '44444444-4444-4444-8444-444444444444' as MeResponse['user']['id'],
    roleIds: [], superAdmin: false, safeguardingReviewer: false, ...overrides,
  },
})

// One test's browser: storage plus an ordinary top-level window on ORIGIN.
// Put back afterwards: the admin suite shares one global across files.
const withBrowser = async (run: (values: Map<string, string>) => Promise<void> | void): Promise<void> => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const values = new Map<string, string>()
  const win = { location: { href: `${ORIGIN}/design/channels`, origin: ORIGIN, pathname: '/design/channels' } } as {
    location: { href: string; origin: string; pathname: string }; parent?: unknown
  }
  win.parent = win
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => { values.delete(key) },
      setItem: (key: string, value: string) => { values.set(key, value) },
    },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win })
  try {
    await run(values)
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

const signIn = (token: string, slot: string | null = SLOT, mode: 'imported' | 'renewable' = 'renewable') => {
  storeToken(token, mode)
  storeAccountSlot(token, slot)
}

test('a fresh renewable bearer with its own snapshot starts authenticated on that snapshot', async () => {
  await withBrowser(() => {
    const token = bearer(3_600)
    signIn(token)
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token }, me())

    const startup = readStartupSession()
    assert.equal(startup.sessionState, 'authenticated')
    assert.equal(startup.token, token)
    assert.equal(startup.accountSlot, SLOT)
    assert.deepEqual(startup.me, me())
    // Deciding wrote nothing, so React may run the initializer twice.
    assert.deepEqual(readStartupSession(), startup)
  })
})

test('a snapshot stored before the safeguarding reviewer flag existed still starts the session', async () => {
  await withBrowser(() => {
    const token = bearer(3_600)
    signIn(token)
    // A snapshot written by an admin release whose `/me` had no `safeguardingReviewer`.
    const olderUser: Partial<MeResponse['user']> = { ...me().user }
    delete olderUser.safeguardingReviewer
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token }, { ...me(), user: olderUser } as MeResponse)

    const startup = readStartupSession()
    assert.equal(startup.sessionState, 'authenticated')
    assert.equal(startup.me?.user.safeguardingReviewer, false)
    assert.deepEqual(startup.me, me())
  })
})

test('a snapshot stored before a member\'s age band was in the session still starts it, with no band', async () => {
  await withBrowser(() => {
    const token = bearer(3_600)
    signIn(token)
    // A snapshot written by an admin release whose `/me` had no `context.ageBand`.
    const olderContext: Partial<MeResponse['context']> = { ...me().context }
    delete olderContext.ageBand
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token },
      { ...me(), context: olderContext } as MeResponse)

    const startup = readStartupSession()
    assert.equal(startup.sessionState, 'authenticated')
    assert.equal(startup.me?.context.ageBand, null)
    assert.deepEqual(startup.me, me())
  })
})

test('a snapshot is applied for its exact bearer, slot and origin only', async () => {
  await withBrowser(() => {
    const token = bearer(3_600)
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token }, me())

    // Another bearer on this device — the next renewal, another tab's sign-in.
    const next = bearer(3_601)
    signIn(next)
    assert.equal(readStartupSession().sessionState, 'loading')
    assert.equal(readStartupSession().me, null)

    // The same bearer named for another slot, or read for another API origin.
    assert.equal(readSessionSnapshot({ accountSlot: OTHER_SLOT, apiOrigin: ORIGIN, token }), null)
    assert.equal(readSessionSnapshot({ accountSlot: SLOT, apiOrigin: 'https://other.nessie.works', token }), null)
    assert.deepEqual(readSessionSnapshot({ accountSlot: SLOT, apiOrigin: `${ORIGIN}/`, token }), me())
  })
})

test('an account switch leaves no snapshot the previous sign-in could paint from', async () => {
  await withBrowser(() => {
    const first = bearer(3_600)
    signIn(first, SLOT)
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token: first }, me())

    // The switch applies the other slot's session; its own `me` replaces this.
    const second = bearer(3_600, 'other-user')
    signIn(second, OTHER_SLOT)
    rememberSessionSnapshot({ accountSlot: OTHER_SLOT, apiOrigin: ORIGIN, token: second }, me({ displayName: 'Bea' }))

    assert.equal(readSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token: first }), null)
    assert.equal(readStartupSession().me?.user.displayName, 'Bea')
  })
})

test('behind the sign-out fence a snapshot is never applied', async () => {
  await withBrowser(() => {
    const token = bearer(3_600)
    signIn(token)
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token }, me())
    blockAmbientRefresh()

    const startup = readStartupSession()
    assert.equal(startup.sessionState, 'unauthenticated')
    assert.equal(startup.signedOutReason, 'device-signed-out')
    assert.equal(startup.me, null)
  })
})

test('an expired or nearly expired renewable bearer still paints its snapshot; an opaque or imported one waits', () => {
  let reads = 0
  const readSnapshot = () => { reads += 1; return me() }
  const startup = (token: string, mode: 'imported' | 'renewable' = 'renewable') =>
    resolveStartupSession({ accountSlot: SLOT, fenced: false, mode, readSnapshot, token })

  assert.equal(startup('opaque-bearer').sessionState, 'loading')
  assert.equal(startup(bearer(3_600), 'imported').sessionState, 'loading')
  assert.equal(startup(bearer(-10), 'imported').sessionState, 'loading')
  assert.equal(reads, 0, 'the snapshot is not even read for them')

  // The renewal runs behind the painted shell (session-snapshot-restoration.ts).
  assert.equal(startup(bearer(-3_600)).sessionState, 'authenticated', 'expired an hour ago')
  assert.equal(startup(bearer(60)).sessionState, 'authenticated', 'inside the renewal leeway')
  assert.equal(startup(bearer(3_600)).sessionState, 'authenticated')
  assert.equal(reads, 3)
})

test('bearer timing reads the bearer’s own exp against the renewal leeway', () => {
  assert.equal(accessTokenTiming(bearer(-1)), 'expired')
  assert.equal(accessTokenTiming(bearer(90)), 'due')
  assert.equal(accessTokenTiming(bearer(600)), 'fresh')
  assert.equal(accessTokenTiming('not-a-jwt'), 'unknown')
})

test('clearing the bearer clears its snapshot and the remembered tenant teams', async () => {
  await withBrowser((values) => {
    const token = bearer(3_600)
    signIn(token)
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token }, me())
    const address = { origin: ORIGIN, slug: 'design', userId: me().user.id }
    rememberTenantTeamAnswer(address, { externalOrgId: 'org', externalTeamId: 'team' }, Date.now())
    assert.ok(readTenantTeamAnswer(address))

    clearStoredToken()

    assert.equal(values.get('nessie.admin.session-snapshot'), undefined)
    assert.equal(readTenantTeamAnswer(address), null)
    assert.equal(readStartupSession().sessionState, 'loading')
  })
})

test('a withheld session forgets its snapshot while its bearer waits on renewal', async () => {
  await withBrowser(() => {
    const token = bearer(3_600)
    signIn(token)
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token }, me())
    forgetSessionSnapshot()
    assert.equal(readStartupSession().sessionState, 'loading')
    assert.equal(readStartupSession().token, token)
  })
})

test('the snapshot never stores the country a single read detected', async () => {
  await withBrowser((values) => {
    const token = bearer(3_600)
    rememberSessionSnapshot({ accountSlot: SLOT, apiOrigin: ORIGIN, token }, { ...me(), detectedCountry: 'CZ' })
    assert.doesNotMatch(values.get('nessie.admin.session-snapshot') ?? '', /detectedCountry|CZ/)
    // Only the bearer's digest binds the record; the credential is not copied.
    assert.equal((values.get('nessie.admin.session-snapshot') ?? '').includes(token), false)
  })
})

test('a remembered tenant team is per origin, team path and person, and only ever a named team', async () => {
  await withBrowser(() => {
    const address = { origin: ORIGIN, slug: 'design', userId: 'user-a' }
    const team = { externalOrgId: 'org', externalTeamId: 'team' }
    rememberTenantTeamAnswer(address, team, Date.now())

    assert.deepEqual(readTenantTeamAnswer(address)?.team, team)
    assert.equal(readTenantTeamAnswer({ ...address, userId: 'user-b' }), null)
    assert.equal(readTenantTeamAnswer({ ...address, slug: 'sales' }), null)
    assert.equal(readTenantTeamAnswer({ ...address, origin: 'https://other.nessie.works' }), null)
    // Older than a month is not a return visit worth seeding.
    assert.equal(readTenantTeamAnswer(address, Date.now() + 31 * 24 * 60 * 60 * 1000), null)
  })
})

test('only a renewable bearer past its exp waits for the renewal before a request', async () => {
  const { renewExpiredBearer } = await import('../src/lib/api-client')
  let renewals = 0
  const renew = async () => { renewals += 1; return 'renewed' }
  assert.equal(renewExpiredBearer('renewable', renew)(bearer(3_600)), null)
  assert.equal(renewExpiredBearer('renewable', renew)(bearer(60)), null, 'still valid: sent while it renews')
  assert.equal(renewExpiredBearer('renewable', renew)('opaque'), null)
  assert.equal(renewExpiredBearer('renewable', renew)(null), null)
  assert.equal(renewExpiredBearer('imported', renew)(bearer(-5)), null, 'an import cannot renew')
  assert.equal(await renewExpiredBearer('renewable', renew)(bearer(-5)), 'renewed')
  assert.equal(renewals, 1)
})