import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { makeMe } from '../e2e/live-entitlements/data'
import { copyShellBootQuery, seedShellBoot, seedShellBootRefusal } from '../src/facades/auth/shell-boot'
import { ApiClientError } from '@nessie/client-core'
import { authKeys } from '../src/facades/auth/keys'
import { organizationKeys, themeSettingsKeys } from '../src/facades/organization/keys'
import { billingKeys } from '../src/facades/billing/keys'
import { siteAgentKeys } from '../src/facades/site-agents/keys'
import { tenantHostKeys } from '../src/facades/team/keys'
import { prepareShellBootSession } from '../src/providers/shell-boot-session-api'
import { parseTeamId, type ShellBoot } from '@nessie/schemas'

test('boot seeds the existing facade keys and a new team replaces every projection', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true,
    value: { location: { hostname: 'fixture.nessie.works', pathname: '/design/admin/agents' } } })
  const client = new QueryClient()
  try {
    for (const team of ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002']) {
      const me = makeMe()
      me.context.teamId = parseTeamId(team)
      const boot: ShellBoot = {
        me, organization: { id: me.context.organizationId, name: team, role: 'owner',
          logoAttachmentId: null, stripImageMetadata: true, nameManagedExternally: false,
          administration: { status: 'allowed' }, theme: null },
        themes: { themes: [], effectiveDefault: 'forest', organizationDefault: null, teamDefault: null,
          canManageOrganization: false, canManageTeam: false },
        billingAccess: null, tenantTeam: { team: { externalOrgId: 'org', externalTeamId: team } },
        siteAgentPilot: { enabled: false, canTeach: false },
      }
      seedShellBoot(client, boot)
      assert.deepEqual(client.getQueryData(authKeys.me), me)
      assert.deepEqual(client.getQueryData(organizationKeys.current), boot.organization)
      assert.deepEqual(client.getQueryData(themeSettingsKeys.scope(me.user.id, me.context.organizationId, team)),
        boot.themes)
      assert.equal(client.getQueryData(billingKeys.access(me.user.id, me.context.organizationId,
        team, me.session.sessionId)), null)
      assert.deepEqual(client.getQueryData(siteAgentKeys.pilot()), boot.siteAgentPilot)
      assert.deepEqual(client.getQueryData(tenantHostKeys.team('fixture.nessie.works', 'design')), boot.tenantTeam)
    }
  } finally {
    client.clear()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('a seeded payment refusal mounts as the same error without a request, and explicit retry recovers', async () => {
  const client = new QueryClient()
  const key = themeSettingsKeys.scope('person', 'org', 'team')
  const refusal = { status: 402, code: 'BILLING_ACCESS_REQUIRED', message: 'Payment required' }
  seedShellBootRefusal(client, key, refusal)
  let reads = 0
  const observer = new QueryObserver(client, { queryKey: key, retryOnMount: false,
    queryFn: async () => { reads += 1; return 'recovered' } })
  const unsubscribe = observer.subscribe(() => undefined)
  try {
    assert.equal(reads, 0)
    const result = observer.getCurrentResult()
    assert.equal(result.isError, true)
    assert.ok(result.error instanceof ApiClientError)
    assert.equal(result.error.status, 402)
    assert.equal(result.error.code, refusal.code)
    await observer.refetch()
    assert.equal(reads, 1)
    assert.equal(observer.getCurrentResult().data, 'recovered')
  } finally { unsubscribe(); client.clear() }
})

test('boot re-seeds a mounted team client while preserving a newer individual endpoint answer', () => {
  const session = new QueryClient()
  const team = new QueryClient()
  const nextTeam = new QueryClient()
  const key = siteAgentKeys.pilot()
  try {
    session.setQueryData(key, { enabled: false }, { updatedAt: 100 })
    copyShellBootQuery(session, team, key)
    assert.deepEqual(team.getQueryData(key), { enabled: false })
    session.setQueryData(key, { enabled: true }, { updatedAt: 200 })
    copyShellBootQuery(session, team, key)
    assert.deepEqual(team.getQueryData(key), { enabled: true })
    team.setQueryData(key, { enabled: true, canTeach: true }, { updatedAt: 300 })
    copyShellBootQuery(session, team, key)
    assert.deepEqual(team.getQueryData(key), { enabled: true, canTeach: true })
    copyShellBootQuery(session, nextTeam, key)
    assert.deepEqual(nextTeam.getQueryData(key), { enabled: true })
    seedShellBootRefusal(session, key, { status: 402, code: 'BILLING_ACCESS_REQUIRED', message: 'Held' })
    copyShellBootQuery(session, team, key)
    assert.ok(team.getQueryState(key)?.error instanceof ApiClientError)
    assert.deepEqual(team.getQueryData(key), { enabled: true, canTeach: true })
  } finally { session.clear(); team.clear(); nextTeam.clear() }
})

test('a verified handoff leaves without booting the departing document', async () => {
  let reads = 0
  const staging = { read: () => undefined, prepare: async () => {
    reads += 1
    throw new Error('The departing document must not boot')
  } }
  const me = makeMe()
  const payload = { token: 'candidate', me, tenantHandoff: { url: 'https://team.example.test/design' } }
  await prepareShellBootSession(staging, payload)
  assert.equal(reads, 0)
  assert.equal(payload.me, me)
})

test('a generic 500 marks only its facade query failed without starting another request', () => {
  const session = new QueryClient()
  const team = new QueryClient()
  let reads = 0
  const me = makeMe()
  session.setQueryData(authKeys.me, me)
  session.setQueryData(organizationKeys.current, { name: 'Still available' })
  const key = siteAgentKeys.pilot()
  seedShellBootRefusal(session, key, { status: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' })
  copyShellBootQuery(session, team, key)
  const observer = new QueryObserver(team, { queryKey: key, retryOnMount: false,
    queryFn: async () => { reads += 1; return { enabled: false } } })
  const unsubscribe = observer.subscribe(() => undefined)
  try {
    assert.equal(observer.getCurrentResult().isError, true)
    assert.equal(observer.getCurrentResult().isFetched, true)
    const error = observer.getCurrentResult().error
    assert.ok(error instanceof ApiClientError)
    assert.equal(error.status, 500)
    assert.equal(error.code, 'INTERNAL_ERROR')
    assert.equal(reads, 0)
    assert.equal(session.getQueryState(authKeys.me)?.status, 'success')
    assert.equal(session.getQueryState(organizationKeys.current)?.status, 'success')
  } finally { unsubscribe(); session.clear(); team.clear() }
})
