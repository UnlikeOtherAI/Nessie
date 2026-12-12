import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

import { sealSecret } from '@nessie/comms-connect'
import { CLIENTS_SERVICE_PURPOSE } from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

// Keep the real credential coordinator and calendar client; replace only provider I/O.
const transport = `data:text/javascript,${encodeURIComponent(
  'export const calendarFetch = (...args) => globalThis.__serviceCalendarFetch(...args)',
)}`
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(specifier, context, nextResolve) {
    return specifier === '@nessie/team-admin/google-calendar-transport'
      ? { shortCircuit: true, url: ${JSON.stringify(transport)} } : nextResolve(specifier, context)
  }
`)}`, import.meta.url)
const { runCalendarEventCreateTool, runCalendarFreeBusyTool } = await import('../src/run/pa-tools/calendar-tools.js')

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const ACCOUNT = '44444444-4444-4444-8444-444444444444'
const OTHER_ACCOUNT = '55555555-5555-4555-8555-555555555555'
const CALENDAR = 'bookings@example.com'
const RING = { activeVersion: 'ci-test', keys: { 'ci-test': 'ci-test-dedicated-encryption-root-material' } }
const previousRing = process.env.NESSIE_ENCRYPTION_KEY_RING
const previousVersion = process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION
test.before(() => {
  process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify(RING.keys)
  process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = RING.activeVersion
})
test.after(() => {
  if (previousRing === undefined) delete process.env.NESSIE_ENCRYPTION_KEY_RING
  else process.env.NESSIE_ENCRYPTION_KEY_RING = previousRing
  if (previousVersion === undefined) delete process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION
  else process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = previousVersion
})

const fixture = (options: { missing?: boolean; scopes?: readonly string[]; changed?: boolean } = {}) => {
  const requests: Array<{ url: string; init: { body?: string; headers?: Record<string, string> } }> = []
  ;(globalThis as Record<string, unknown>).__serviceCalendarFetch = async (
    url: string, init: (typeof requests)[number]['init'],
  ) => {
    requests.push({ url, init })
    return { ok: true, status: 200, json: async () => ({ calendars: { [CALENDAR]: { busy: [] } }, id: 'event' }) }
  }
  const scopes = options.scopes ?? [
    ...getGoogleCapability('calendar.freebusy').scopes, ...getGoogleCapability('calendar.write').scopes,
  ]
  const account = (id: string) => ({ id, organizationId: ORGANIZATION, teamId: TEAM, ownerUserId: USER,
    provider: 'google', status: 'active', externalTenantId: null, externalUserId: `${id}@example.com`,
    grantedScopes: id === ACCOUNT ? scopes : getGoogleCapability('calendar.write').scopes,
    disabledCapabilities: [], credential: { expiresAt: new Date(Date.now() + 3_600_000),
      accessTokenCiphertext: sealSecret(RING, id === ACCOUNT ? 'named-account-token' : 'other-account-token',
        'comms.credential'), refreshTokenCiphertext: null } })
  const accounts = [account(OTHER_ACCOUNT), ...(options.missing ? [] : [account(ACCOUNT)])]
  const lookups: unknown[] = []
  let escalations = 0
  const context = { run: { id: 'run' }, channel: { organizationId: ORGANIZATION },
    actorContext: { actor: { actorType: 'agent', actorId: 'agent' },
      actionContext: { purpose: CLIENTS_SERVICE_PURPOSE, clientsServiceRequestId: 'request', effectiveUserId: USER },
      tenant: { organizationId: ORGANIZATION, teamId: TEAM } },
    prisma: {
      commsServiceRequest: { updateMany: async () => ({ count: 0 }),
        findFirst: async () => ({ id: 'request', status: 'running', runId: 'run', serviceRevision: 1,
          service: { id: 'service', name: 'Bookings', revision: options.changed ? 2 : 1, pausedAt: null,
            capability: { kind: 'calendar', accountId: ACCOUNT, calendarId: CALENDAR,
              operations: ['freebusy', 'create'] } } }) },
      commsConnection: { findMany: async ({ where }: { where: Record<string, string> }) => {
        lookups.push(where)
        return accounts.filter((row) => row.id === where.id && row.ownerUserId === where.ownerUserId
          && row.organizationId === where.organizationId && row.teamId === where.teamId)
      }, findUnique: async ({ where }: { where: { id: string } }) => accounts.find((row) => row.id === where.id) },
      channel: { findFirst: async () => { escalations += 1; throw new Error('Service attempted permission escalation') } },
    },
  } as unknown as BuiltinToolRuntimeContext
  return { context, escalations: () => escalations, lookups, requests }
}

const timeRange = { timeMin: '2026-11-05T09:00:00Z', timeMax: '2026-11-05T17:00:00Z' }

test('a service reads the named account and named calendar even when another account is available', async () => {
  const h = fixture()
  await runCalendarFreeBusyTool(h.context, timeRange)
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0]!.init.headers?.authorization, 'Bearer named-account-token')
  assert.deepEqual(JSON.parse(h.requests[0]!.init.body!).items, [{ id: CALENDAR }])
  assert.deepEqual(h.lookups, [{ organizationId: ORGANIZATION, ownerUserId: USER, teamId: TEAM,
    provider: 'google', status: { not: 'disconnected' }, id: ACCOUNT }])
})

test('a service creates its event through the named account on the named calendar', async () => {
  const h = fixture()
  await runCalendarEventCreateTool(h.context, { calendarId: CALENDAR, title: 'Table for four',
    start: timeRange.timeMin, end: timeRange.timeMax })
  assert.equal(h.requests.length, 1)
  assert.ok(h.requests[0]!.url.includes(encodeURIComponent(CALENDAR)))
  assert.equal(h.requests[0]!.init.headers?.authorization, 'Bearer named-account-token')
})

for (const [name, options] of [
  ['missing named account', { missing: true }], ['missing scope', { scopes: [] }],
  ['changed service', { changed: true }],
] as const) {
  test(`${name} fails without substituting another account or posting a permission card`, async () => {
    const h = fixture(options)
    await assert.rejects(runCalendarFreeBusyTool(h.context, timeRange))
    assert.equal(h.requests.length, 0)
    assert.equal(h.escalations(), 0)
  })
}
