import assert from 'node:assert/strict'

import { DeepCrmSyncStateSchema, type IntegratedProductResponse } from '@nessie/schemas'

import { registerCommsCustomerAuthorityRoutes } from '../src/routes/comms/customer-authorities.js'
import { registerIntegrationProductRoutes } from '../src/routes/integrations/products.js'
import { deepCrmSyncNeedingReauthorization } from '../src/services/admin-overview.js'
import { DeepCrmMappingError, type CustomerProvider } from '@nessie/team-admin'
import { DeepCrmSyncFailure } from '../src/services/deepcrm-sync.js'
import {
  actorFor,
  DEEPCRM_TEST_URL,
  deepCrmTool,
  FIXTURE_TOOLS,
  freshList,
  ORIGIN,
  RECORDS_GROUP,
  routeApp,
  scriptedProbe,
  seedParkedDeepCrmApproval,
  withDeepCrmSeed,
  type DeepCrmSeed,
} from './deepcrm-postgres-fixture.js'

/**
 * The team switch and the sync (docs/plans/2026-09-28-deepcrm-agent-tools,
 * team-enablement.md; waves-and-verification.md cases 14, 15 and 18): the
 * Clients CRM choice turns DeepCRM's agent tools on and off, Refresh and Sync
 * as me keep them current, and the products entry says where a team stands
 * without carrying the sync state itself.
 */

/** The mapping step of a DeepCRM save, which reaches DeepCRM in production. */
const preparedProvider = async (): Promise<CustomerProvider> => ({
  list: async () => { throw new Error('not listed in a save') },
  get: async () => null,
  create: async () => { throw new Error('not created in a save') },
  lifecycleStages: async () => ({ stages: [] }), lifecycleSummary: async () => { throw new Error('not summarised in a save') },
  prepare: async () => undefined,
})

const deepCrmBody = { provider: 'deepcrm', objectType: 'person', displayNameAttribute: 'full_name' }

const instanceOf = (s: DeepCrmSeed, teamId = s.teamId) =>
  s.prisma.mcpServerInstance.findFirst({
    where: { organizationId: s.organizationId, scopeType: 'team', scopeId: teamId, catalogEntry: { name: 'deep-crm' } },
    select: { id: true, credentialRef: true, transportConfig: true, requiresExplicitToolGrant: true },
  })

const syncStateOf = async (s: DeepCrmSeed, teamId = s.teamId) => {
  const row = await s.prisma.productTeamEnablement.findUnique({
    where: { organizationId_teamId_productSlug: { organizationId: s.organizationId, teamId, productSlug: 'deep-crm' } },
  })
  return { enabled: row?.enabled ?? null, sync: row ? DeepCrmSyncStateSchema.parse(row.metadata).sync : null }
}

const deepCrmEntry = async (app: Awaited<ReturnType<typeof routeApp>>['app']): Promise<IntegratedProductResponse> => {
  const response = await app.inject({ method: 'GET', url: '/api/v1/integrations/products' })
  assert.equal(response.statusCode, 200)
  const entry = (response.json().data as IntegratedProductResponse[]).find((product) => product.slug === 'deep-crm')
  assert.ok(entry, 'the deep-crm product is listed')
  return entry
}

withDeepCrmSeed('DeepCRM stays enabled when a legacy client tries to select HubSpot', async (s) => {
  const owner = (await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }))
  const { app, deps, as } = routeApp(s, owner)
  const probe = scriptedProbe(async () => freshList())
  registerCommsCustomerAuthorityRoutes(app, deps, {
    resolveProvider: preparedProvider, readTools: probe,
  })
  registerIntegrationProductRoutes(app, deps, undefined, { resolveProvider: preparedProvider,
    readTools: scriptedProbe(async () => freshList()) })

  const saved = await app.inject({
    method: 'PUT', url: `/api/v1/comms/crm-authorities/${s.teamId}`, headers: { origin: ORIGIN }, payload: deepCrmBody,
  })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.deepEqual(probe.calls[0]?.person, owner.actionContext.uoaIdentity)
  assert.deepEqual(probe.calls[0]?.team, { externalOrgId: s.externalOrgId, externalTeamId: s.externalTeamId })
  assert.equal(probe.calls[0]?.knownEtag, undefined, 'the first read is always the whole list')

  const instance = await instanceOf(s)
  assert.ok(instance, 'the team-scoped managed instance exists')
  assert.equal(instance.credentialRef, null, 'the instance carries no credential: the one caller signs')
  assert.deepEqual(instance.transportConfig, { transport: 'http', url: DEEPCRM_TEST_URL })
  const rows = await s.prisma.toolRegistryEntry.findMany({
    where: { mcpInstanceId: instance.id }, select: { id: true, status: true, metadata: true, toolId: true },
  })
  assert.equal(rows.length, FIXTURE_TOOLS.length)
  assert.ok(rows.every((row) => row.status === 'active'))
  const { enabled, sync } = await syncStateOf(s)
  assert.equal(enabled, true)
  assert.equal(sync?.identity.userId, s.owner.id, 'the saving person is the sync identity')
  assert.equal(sync?.identity.subject, `uoa-${s.owner.id}`)
  assert.equal(sync?.identity.teamId, s.externalTeamId)
  assert.equal(sync?.toolListEtag, 'build-1')
  assert.deepEqual(sync?.counts, { tools: 4, explicit: 2, groups: 3 })
  const audit = await s.prisma.auditLog.findFirst({
    where: { organizationId: s.organizationId, action: 'integration.deepcrm.enabled' },
  })
  assert.ok(audit, 'the enable is audited')

  const ready = await deepCrmEntry(app)
  assert.equal(ready.crm?.state, 'ready')
  assert.equal(ready.crm?.toolCount, 4)
  assert.deepEqual(ready.teamEnablement?.metadata, {}, 'the sync state never reaches the wire')
  const wire = JSON.stringify(ready)
  for (const secret of [`uoa-${s.owner.id}`, 'tokenVersion', 'Filter with operators', 'guides', 'subject']) {
    assert.equal(wire.includes(secret), false, `the products entry carries no ${secret}`)
  }

  // A pending card of the team and a policy key on one of its rows: both go with the switch.
  const parked = await seedParkedDeepCrmApproval(s, { kind: 'approval', requester: s.member })
  const explicitRow = rows.find((row) => row.toolId.endsWith(':crm_record_delete'))
  assert.ok(explicitRow)
  await s.prisma.agent.update({ where: { id: s.sharedAgentId }, data: { toolPolicy: { [explicitRow.id]: true } } })

  as(owner)
  const hubspot = await app.inject({
    method: 'PUT', url: `/api/v1/comms/crm-authorities/${s.teamId}`, headers: { origin: ORIGIN },
    payload: { provider: 'hubspot', accessToken: 'a-hubspot-token-long-enough', dedicatedScopeConfirmed: true },
  })
  assert.equal(hubspot.statusCode, 400, hubspot.body)
  assert.equal((await instanceOf(s))?.id, instance.id, 'a refused HubSpot choice preserves DeepCRM')
  assert.equal(await s.prisma.toolRegistryEntry.count({ where: { id: { in: rows.map((row) => row.id) } } }), rows.length)
  assert.equal((await syncStateOf(s)).enabled, true)
  const policy = (await s.prisma.agent.findUniqueOrThrow({ where: { id: s.sharedAgentId } })).toolPolicy
  assert.deepEqual(policy, { [explicitRow.id]: true })
  const pending = await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: parked.approval.id } })
  assert.equal(pending.status, 'pending', 'retiring HubSpot never cancels a DeepCRM approval')
  assert.equal((await deepCrmEntry(app)).crm?.state, 'ready')
})

withDeepCrmSeed('a DeepCRM probe that fails leaves no authority and no instance', async (s) => {
  const { app, deps } = routeApp(s, (await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })))
  registerCommsCustomerAuthorityRoutes(app, deps, {
    resolveProvider: preparedProvider,
    readTools: scriptedProbe(async () => {
      throw new DeepCrmSyncFailure('deepcrm_unreachable', 'DeepCRM could not be reached.')
    }),
  })
  const saved = await app.inject({
    method: 'PUT', url: `/api/v1/comms/crm-authorities/${s.teamId}`, headers: { origin: ORIGIN }, payload: deepCrmBody,
  })
  assert.equal(saved.statusCode, 503)
  assert.equal(saved.json().error.code, 'CRM_UNAVAILABLE')
  assert.equal(await s.prisma.commsCrmAuthority.count({ where: { teamId: s.teamId } }), 0)
  assert.equal(await instanceOf(s), null)
})

withDeepCrmSeed('Refresh and Sync as me: the status matrix, the etag, and the production team', async (s) => {
  // The team that chose DeepCRM before agent tools: an authority, nothing else.
  await s.prisma.commsCrmAuthority.create({
    data: {
      organizationId: s.organizationId, teamId: s.teamId, externalOrgId: s.externalOrgId,
      externalTeamId: s.externalTeamId, provider: 'deepcrm', connectionRef: 'deep-crm',
      objectType: 'person', displayNameAttribute: 'full_name',
    },
  })
  const owner = (await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }))
  const { app, deps, as } = routeApp(s, owner)
  let answer: 'fresh' | 'changed' | 'down' = 'fresh'
  const probe = scriptedProbe(async (input) => {
    if (answer === 'down') throw new DeepCrmSyncFailure('deepcrm_unreachable', 'DeepCRM could not be reached.')
    if (answer === 'changed') {
      return freshList([...FIXTURE_TOOLS, deepCrmTool('crm_record_restore', RECORDS_GROUP, 'standard')], 'build-2')
    }
    return input.knownEtag === 'build-1' ? { unchanged: true, toolListEtag: 'build-1' } : freshList()
  })
  registerIntegrationProductRoutes(app, deps, probe)
  const sync = (payload: Record<string, unknown> = {}) =>
    app.inject({ method: 'POST', url: '/api/v1/integrations/products/deep-crm/sync', payload })

  assert.equal((await deepCrmEntry(app)).crm?.state, 'not_synced')

  as((await actorFor(s, s.member, { orgRole: 'member', teamRole: 'member' })))
  assert.equal((await sync({ adoptIdentity: true })).statusCode, 403)
  as((await actorFor(s, s.admin, { orgRole: 'member', teamRole: 'admin', signedIn: false })))
  const unsigned = await sync({ adoptIdentity: true })
  assert.equal(unsigned.statusCode, 403, 'a 401 would read as the admin session expiring')
  assert.equal(unsigned.json().error.code, 'UOA_ACCESS_REVOKED')

  // Sync as me repairs the team: instance, projection, the presser as the sync identity.
  as((await actorFor(s, s.admin, { orgRole: 'member', teamRole: 'admin' })))
  const repaired = await sync({ adoptIdentity: true })
  assert.equal(repaired.statusCode, 200, repaired.body)
  assert.equal(repaired.json().data.crm.state, 'ready')
  assert.equal(repaired.json().data.crm.viewer.canConfigure, true)
  assert.ok(await instanceOf(s))
  const first = (await syncStateOf(s)).sync
  assert.equal(first?.identity.userId, s.admin.id)

  // An unchanged etag moves the timestamps and nothing else.
  as(owner)
  const projectedRows = { where: { mcpInstanceId: (await instanceOf(s))?.id ?? '' }, orderBy: { id: 'asc' as const } }
  const rowsBefore = await s.prisma.toolRegistryEntry.findMany({
    ...projectedRows, select: { id: true, updatedAt: true },
  })
  const refreshed = await sync()
  assert.equal(refreshed.statusCode, 200, refreshed.body)
  const second = (await syncStateOf(s)).sync
  assert.equal(second?.identity.userId, s.admin.id, 'Refresh leaves the sync identity alone')
  assert.equal(second?.toolListEtag, 'build-1')
  assert.notEqual(second?.lastSyncedAt, first?.lastSyncedAt)
  assert.deepEqual(
    await s.prisma.toolRegistryEntry.findMany({ ...projectedRows, select: { id: true, updatedAt: true } }),
    rowsBefore,
  )

  // DeepCRM down: 503 with the reason, the projection untouched, the health recorded.
  answer = 'down'
  const down = await sync()
  assert.equal(down.statusCode, 503)
  assert.equal(down.json().error.code, 'DEEP_CRM_UNAVAILABLE')
  assert.equal(down.json().error.details.reason, 'deepcrm_unreachable')
  const unhealthy = (await syncStateOf(s)).sync
  assert.equal(unhealthy?.health, 'unavailable')
  assert.equal(unhealthy?.healthRevision, (second?.healthRevision ?? 0) + 1)
  const entry = await deepCrmEntry(app)
  assert.equal(entry.crm?.state, 'unavailable')
  assert.equal(entry.crm?.health.reason, 'deepcrm_unreachable')
  assert.equal(entry.crm?.toolCount, 4, 'agents keep the tools they have')

  // A moved etag re-projects, and Sync as me adopts the presser.
  answer = 'changed'
  const adopted = await sync({ adoptIdentity: true })
  assert.equal(adopted.statusCode, 200, adopted.body)
  const third = (await syncStateOf(s)).sync
  assert.equal(third?.identity.userId, s.owner.id)
  assert.equal(third?.toolListEtag, 'build-2')
  assert.equal(third?.health, 'ok')
  assert.equal(third?.counts.tools, 5)

  // The sweep found the sync identity no longer verifies: the page says so, and so does the Overview.
  const key = { organizationId: s.organizationId, teamId: s.teamId, productSlug: 'deep-crm' }
  const row = await s.prisma.productTeamEnablement.findUniqueOrThrow({
    where: { organizationId_teamId_productSlug: key },
  })
  const metadata = DeepCrmSyncStateSchema.parse(row.metadata)
  await s.prisma.productTeamEnablement.update({
    where: { organizationId_teamId_productSlug: key },
    data: { metadata: { ...metadata, sync: { ...metadata.sync, health: 'needs_reauthorization', healthReason: 'uoa_refused' } } },
  })
  assert.equal((await deepCrmEntry(app)).crm?.state, 'needs_reauthorization')
  assert.deepEqual(await deepCrmSyncNeedingReauthorization(s.prisma, s.organizationId), {
    count: 1, kind: 'deep_crm_sync_needs_reauthorization', teamId: s.teamId,
  })

  const unavailable = routeApp(s, owner, { deepCrmMcpIdentity: null })
  registerIntegrationProductRoutes(unavailable.app, unavailable.deps, probe)
  const notConfigured = await unavailable.app.inject({
    method: 'POST', url: '/api/v1/integrations/products/deep-crm/sync', payload: {},
  })
  assert.equal(notConfigured.statusCode, 503)
  assert.equal(notConfigured.json().error.details.reason, 'not_configured')

  await s.prisma.commsCrmAuthority.update({
    where: { organizationId_teamId: { organizationId: s.organizationId, teamId: s.teamId } },
    data: { provider: 'hubspot' },
  })
  const notCrm = await sync()
  assert.equal(notCrm.statusCode, 409)
  assert.equal(notCrm.json().error.code, 'DEEP_CRM_NOT_TEAM_CRM')
})

withDeepCrmSeed('the products entry: crm only in a team, the live role, and no second switch', async (s) => {
  const member = (await actorFor(s, s.member, { orgRole: 'member', teamRole: 'member' }))
  const { app, deps, as } = routeApp(s, member)
  registerIntegrationProductRoutes(app, deps, undefined, { resolveProvider: preparedProvider,
    readTools: scriptedProbe(async () => freshList()) })

  const notSelected = await deepCrmEntry(app)
  assert.equal(notSelected.crm?.state, 'not_synced')
  assert.deepEqual(notSelected.crm?.viewer, { canConfigure: false, role: 'member', signedIn: true })

  as({ ...member, tenant: { organizationId: s.organizationId } } as typeof member)
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/integrations/products' })).statusCode, 403,
    'a bound request cannot omit its admitted selected team')

  as((await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })))
  const owner = await deepCrmEntry(app)
  assert.deepEqual(owner.crm?.viewer, { canConfigure: true, role: 'owner', signedIn: true })

  const toggle = await app.inject({
    method: 'PATCH', url: '/api/v1/integrations/products/deep-crm/team-enablement', payload: { enabled: true },
  })
  assert.equal(toggle.statusCode, 409)
  assert.equal(toggle.json().error.code, 'DEEP_CRM_ENABLED_THROUGH_CRM_SETTINGS')

  const unconfigured = routeApp(s, (await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })), {
    deepCrmMcpIdentity: null,
  })
  registerIntegrationProductRoutes(unconfigured.app, unconfigured.deps)
  const missingKey = await deepCrmEntry(unconfigured.app)
  assert.equal(missingKey.crm?.state, 'unavailable')
  assert.equal(missingKey.crm?.health.reason, 'not_configured')
})

withDeepCrmSeed('the first Clients read links DeepCRM and prepares tools without a setup mutation', async (s) => {
  const owner = await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })
  const { app, deps } = routeApp(s, owner)
  const probe = scriptedProbe(async () => freshList())
  let prepared = 0
  registerCommsCustomerAuthorityRoutes(app, deps, {
    readTools: probe,
    resolveProvider: async () => ({ ...await preparedProvider(), prepare: async () => { prepared += 1 } }),
  })
  const read = () => app.inject({ method: 'GET', url: '/api/v1/comms/crm-authorities' })
  const first = await read()
  assert.equal(first.statusCode, 200, first.body)
  const authority = first.json().data.authorities[0]
  assert.equal(authority.provider, 'deepcrm')
  assert.equal(authority.objectType, 'person')
  assert.equal(authority.emailAttribute, 'emails')
  assert.equal(authority.phoneAttribute, 'phones')
  assert.equal(authority.externalTeamId, s.externalTeamId)
  assert.equal(first.json().data.teams[0]?.name, s.teamName, 'the team name is read from UOA')
  assert.equal((await s.prisma.team.findUniqueOrThrow({ where: { id: s.teamId } })).name, null)
  assert.equal((await syncStateOf(s)).enabled, true)
  assert.equal((await read()).statusCode, 200)
  assert.equal(prepared, 1, 'a second read does not apply templates again')
  assert.equal(probe.calls.length, 1)
})

withDeepCrmSeed('automatic CRM setup retries an outage without replacing the team binding', async (s) => {
  const { app, deps } = routeApp(s, await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }))
  let unavailable = true
  registerCommsCustomerAuthorityRoutes(app, deps, {
    resolveProvider: preparedProvider,
    readTools: scriptedProbe(async () => {
      if (unavailable) throw new DeepCrmSyncFailure('deepcrm_unreachable', 'Try later')
      return freshList()
    }),
  })
  const read = () => app.inject({ method: 'GET', url: '/api/v1/comms/crm-authorities' })
  assert.equal((await read()).statusCode, 503)
  const binding = await s.prisma.commsCrmAuthority.findFirstOrThrow({ where: { teamId: s.teamId } })
  assert.equal(await instanceOf(s), null)
  unavailable = false
  assert.equal((await read()).statusCode, 200)
  assert.equal((await s.prisma.commsCrmAuthority.findFirstOrThrow({ where: { teamId: s.teamId } })).id, binding.id)
  assert.equal((await syncStateOf(s)).enabled, true)
})

withDeepCrmSeed('automatic linking never borrows an administrator or binds another UOA team', async (s) => {
  const member = await actorFor(s, s.member, { orgRole: 'member', teamRole: 'member' })
  const { app, deps, as } = routeApp(s, member)
  const probe = scriptedProbe(async () => { throw new Error('A member cannot provision agent tools') })
  registerCommsCustomerAuthorityRoutes(app, deps, {
    readTools: probe, resolveProvider: async () => { throw new Error('A member cannot provision the CRM schema') },
  })
  const read = () => app.inject({ method: 'GET', url: '/api/v1/comms/crm-authorities' })
  const response = await read()
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().data.authorities[0]?.provider, 'deepcrm')
  assert.equal(await instanceOf(s), null)
  assert.equal(probe.calls.length, 0)
  await s.prisma.commsCrmAuthority.deleteMany({ where: { teamId: s.teamId } })
  as({ ...member, actionContext: { ...member.actionContext,
    uoaIdentity: { ...member.actionContext.uoaIdentity!, teamId: 'another-uoa-team' } } })
  const mismatched = await read()
  assert.equal(mismatched.statusCode, 403, mismatched.body)
  assert.equal(await s.prisma.commsCrmAuthority.count({ where: { teamId: s.teamId } }), 0)
})

withDeepCrmSeed('a mapping failure keeps the saved fields readable for correction', async (s) => {
  const { app, deps } = routeApp(s, await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }))
  const authority = await s.prisma.commsCrmAuthority.create({ data: {
    organizationId: s.organizationId, teamId: s.teamId, externalOrgId: s.externalOrgId,
    externalTeamId: s.externalTeamId, provider: 'deepcrm', connectionRef: 'deep-crm',
    objectType: 'person', displayNameAttribute: 'missing_name',
  } })
  registerCommsCustomerAuthorityRoutes(app, deps, {
    resolveProvider: async () => ({ ...await preparedProvider(), prepare: async () => {
      throw new DeepCrmMappingError(['displayNameAttribute'], 'The mapped name attribute is missing')
    } }),
    readTools: scriptedProbe(async () => { throw new Error('Invalid mappings cannot project tools') }),
  })
  const response = await app.inject({ method: 'GET', url: '/api/v1/comms/crm-authorities' })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().data.authorities[0]?.displayNameAttribute, 'missing_name')
  assert.equal((await s.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })).provider, 'deepcrm')
  assert.equal(await instanceOf(s), null)
})
