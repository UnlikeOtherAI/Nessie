import assert from 'node:assert/strict'

import { DeepCrmToolGroupsResponseSchema, UserAlertRecordSchema } from '@nessie/schemas'
import type { TeamMemberRecord } from '@nessie/schemas'
import { UoaRosterUnavailableError, type NotificationRecipientDeps } from '@nessie/team-admin'

import { registerCommsCustomerAuthorityRoutes } from '../src/routes/comms/customer-authorities.js'
import { registerIntegrationProductRoutes } from '../src/routes/integrations/products.js'
import { listUserAlerts } from '../src/services/alerts.js'
import type { CustomerProvider } from '../src/services/comms/customer-provider.js'
import { DeepCrmSyncFailure } from '../src/services/deepcrm-sync.js'
import {
  actorFor,
  deepCrmTool,
  FIXTURE_TOOLS,
  freshList,
  ORIGIN,
  QUALITY_GROUP,
  RECORDS_GROUP,
  routeApp,
  scriptedProbe,
  withDeepCrmSeed,
  type DeepCrmSeed,
} from './deepcrm-postgres-fixture.js'

/**
 * What people hear when a team's DeepCRM changes
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md step 7): every
 * commit that moves the projection or the team's DeepCRM state publishes the
 * content-free `integration.product.updated` on the organisation lane, and a
 * build that brings tools waiting for an owner's grant rings each owner once.
 * The About tab's group read is the Access tab's rows with no agent.
 */

const preparedProvider = async (): Promise<CustomerProvider> => ({
  list: async () => { throw new Error('not listed in a save') },
  get: async () => null,
  create: async () => { throw new Error('not created in a save') },
  lifecycleStages: async () => ({ stages: [] }),
  lifecycleSummary: async () => { throw new Error('not summarised in a save') },
  prepare: async () => undefined,
})

const deepCrmBody = { provider: 'deepcrm', objectType: 'person', displayNameAttribute: 'full_name' }

/** The frames the route handed the realtime hub, as `[scopes, { event, data }]`. */
const productFrames = (published: unknown[]) => (published as Array<[unknown, { event: string; data: unknown }]>)
  .filter(([, input]) => input.event === 'integration.product.updated')

const expectedFrame = (s: DeepCrmSeed) => [
  // The team's own lane: another team of the organisation never hears it.
  [{ kind: 'team', organizationId: s.organizationId, teamId: s.teamId }],
  { event: 'integration.product.updated', data: { productSlug: 'deep-crm', teamId: s.teamId } },
]

const toolsChangedAlerts = (s: DeepCrmSeed) => s.prisma.userAlert.findMany({
  where: { organizationId: s.organizationId, kind: 'deep_crm_tools_changed' },
  select: { userId: true, eventKey: true },
})

const liveOwnerRoster = (s: DeepCrmSeed): NotificationRecipientDeps => {
  const people: TeamMemberRecord[] = [
    { uoaSub: `uoa-${s.owner.id}`, status: 'ACTIVE', orgRole: 'owner', teamRole: 'owner' },
    { uoaSub: `uoa-${s.admin.id}`, status: 'ACTIVE', orgRole: 'admin', teamRole: 'admin' },
    { uoaSub: `uoa-${s.member.id}`, status: 'ACTIVE', orgRole: 'member', teamRole: 'member' },
  ]
  return {
    uoaConfigured: true,
    readOrganization: async () => ({ items: people, meta: { hasMore: false } }),
    readTeam: async (team) => {
      assert.deepEqual(team, { externalOrgId: s.externalOrgId, externalTeamId: s.externalTeamId })
      return { items: people, meta: { hasMore: false } }
    },
  }
}

withDeepCrmSeed('choosing DeepCRM, and leaving it, redraws open pages and rings nobody', async (s) => {
  const owner = actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })
  const { app, deps, published } = routeApp(s, owner)
  registerCommsCustomerAuthorityRoutes(app, deps, async () => '123456', {
    resolveProvider: preparedProvider, readTools: scriptedProbe(async () => freshList()),
  })
  const saved = await app.inject({
    method: 'PUT', url: `/api/comms/crm-authorities/${s.teamId}`, headers: { origin: ORIGIN }, payload: deepCrmBody,
  })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.deepEqual(productFrames(published), [expectedFrame(s)])
  assert.deepEqual(await toolsChangedAlerts(s), [],
    'the person who chose DeepCRM is looking at its tools; the first projection rings nobody')

  const hubspot = await app.inject({
    method: 'PUT', url: `/api/comms/crm-authorities/${s.teamId}`, headers: { origin: ORIGIN },
    payload: { provider: 'hubspot', accessToken: 'a-hubspot-token-long-enough', dedicatedScopeConfirmed: true },
  })
  assert.equal(hubspot.statusCode, 200, hubspot.body)
  assert.deepEqual(productFrames(published), [expectedFrame(s), expectedFrame(s)], 'turning it off redraws too')
})

withDeepCrmSeed('a new build with a tool waiting for a grant rings current team owners and admins once', async (s) => {
  await s.prisma.commsCrmAuthority.create({
    data: {
      organizationId: s.organizationId, teamId: s.teamId, externalOrgId: s.externalOrgId,
      externalTeamId: s.externalTeamId, provider: 'deepcrm', connectionRef: 'deep-crm',
      objectType: 'person', displayNameAttribute: 'full_name',
    },
  })
  const owner = actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })
  const { app, deps, published } = routeApp(s, owner)
  const build2 = [...FIXTURE_TOOLS, deepCrmTool('crm_unmerge', QUALITY_GROUP, 'explicit'),
    deepCrmTool('crm_record_restore', RECORDS_GROUP, 'standard')]
  let answer: 'build-1' | 'build-2' | 'down' = 'build-1'
  const probe = scriptedProbe(async (input) => {
    if (answer === 'down') throw new DeepCrmSyncFailure('deepcrm_unreachable', 'DeepCRM could not be reached.')
    const [descriptors, etag] = answer === 'build-2'
      ? [build2, 'build-2'] as const
      : [FIXTURE_TOOLS, 'build-1'] as const
    return input.knownEtag === etag ? { unchanged: true, toolListEtag: etag } : freshList([...descriptors], etag)
  })
  registerIntegrationProductRoutes(app, deps, probe, liveOwnerRoster(s), async (team, identity) => {
    assert.deepEqual(team, { externalOrgId: s.externalOrgId, externalTeamId: s.externalTeamId })
    assert.equal(identity.subject, `uoa-${s.owner.id}`)
    return 'Sales EMEA (current UOA name)'
  })
  const sync = (payload: Record<string, unknown> = {}) =>
    app.inject({ method: 'POST', url: '/api/integrations/products/deep-crm/sync', payload })

  // Sync as me for the team that chose DeepCRM before agents could use it: a first projection.
  assert.equal((await sync({ adoptIdentity: true })).statusCode, 200)
  assert.deepEqual(await toolsChangedAlerts(s), [])
  assert.equal(productFrames(published).length, 1)

  // DeepCRM down: the health moved, so open pages redraw; nobody is rung.
  answer = 'down'
  assert.equal((await sync()).statusCode, 503)
  assert.equal(productFrames(published).length, 2)
  // Down again: nothing moved, nothing published.
  assert.equal((await sync()).statusCode, 503)
  assert.equal(productFrames(published).length, 2)

  answer = 'build-2'
  assert.equal((await sync()).statusCode, 200)
  assert.deepEqual((await toolsChangedAlerts(s)).sort((a, b) => a.userId.localeCompare(b.userId)), [
    { userId: s.admin.id, eventKey: `deep-crm-tools-changed:${s.teamId}:build-2` },
    { userId: s.owner.id, eventKey: `deep-crm-tools-changed:${s.teamId}:build-2` },
  ].sort((a, b) => a.userId.localeCompare(b.userId)), 'one row per organisation owner/admin, keyed by the build')
  // The same build read again moves timestamps and rings nobody twice.
  assert.equal((await sync()).statusCode, 200)
  assert.equal((await toolsChangedAlerts(s)).length, 2)
  assert.ok(productFrames(published).every((frame) => JSON.stringify(frame) === JSON.stringify(expectedFrame(s))))

  const ownerAuthority = {
    kind: 'uoa' as const,
    organizationId: s.organizationId,
    userId: s.owner.id,
    selectedTeamId: s.teamId,
    selectedExternalTeamId: s.externalTeamId,
    externalTeamIds: [s.externalTeamId],
    localTeamIds: [s.teamId],
    organizationRole: 'owner',
  }
  const liveTeamName = async (team: { externalOrgId: string; externalTeamId: string }) => {
    assert.deepEqual(team, { externalOrgId: s.externalOrgId, externalTeamId: s.externalTeamId })
    return 'Sales EMEA (current UOA name)'
  }
  const bell = await listUserAlerts(s.prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.owner.id,
    currentAuthority: ownerAuthority,
    uoaIdentity: actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }).actionContext.uoaIdentity,
    uoaConfigured: true,
    readTeamName: liveTeamName,
  })
  const alert = bell.data.find((row) => row.kind === 'deep_crm_tools_changed')
  assert.equal(alert?.deepCrmTeamName, 'Sales EMEA (current UOA name)',
    'the bell hydrates the selected bound team label from the live UOA reader')
  assert.doesNotThrow(() => UserAlertRecordSchema.parse(alert))
  const selectedSwitchIdentity = {
    ...actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }).actionContext.uoaIdentity!,
    teamId: s.otherExternalTeamId,
  }
  const selectedSwitchBell = await listUserAlerts(s.prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.owner.id,
    currentAuthority: ownerAuthority,
    uoaIdentity: selectedSwitchIdentity,
    uoaConfigured: true,
    readTeamName: async (team, identity) => {
      assert.deepEqual(team, { externalOrgId: s.externalOrgId, externalTeamId: s.externalTeamId })
      assert.equal(identity.teamId, s.otherExternalTeamId,
        'the active identity team may differ from the canonically admitted selected target')
      return 'Sales EMEA (current UOA name)'
    },
  })
  assert.equal(selectedSwitchBell.data.find((row) => row.kind === 'deep_crm_tools_changed')?.deepCrmTeamName,
    'Sales EMEA (current UOA name)')
  const missingName = await listUserAlerts(s.prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.owner.id,
    currentAuthority: ownerAuthority,
    uoaIdentity: actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }).actionContext.uoaIdentity,
    uoaConfigured: true,
    readTeamName: async () => null,
  })
  assert.equal(missingName.data.find((row) => row.kind === 'deep_crm_tools_changed')?.deepCrmTeamName, null,
    'a live response without a name stays explicitly unavailable')
  let wrongIdentityLabelReads = 0
  const wrongIdentityBell = await listUserAlerts(s.prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.owner.id,
    currentAuthority: ownerAuthority,
    uoaIdentity: {
      ...actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }).actionContext.uoaIdentity!,
      subject: 'unlinked-uoa-subject',
    },
    uoaConfigured: true,
    readTeamName: async () => {
      wrongIdentityLabelReads += 1
      return 'Wrong subject label'
    },
  })
  assert.equal(wrongIdentityBell.data.find((row) => row.kind === 'deep_crm_tools_changed')?.deepCrmTeamName, null,
    'a UOA subject not linked to the current stable principal cannot label this alert')
  assert.equal(wrongIdentityLabelReads, 0, 'wrong-subject labels are refused before the UOA read')
  await assert.rejects(listUserAlerts(s.prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.owner.id,
    currentAuthority: ownerAuthority,
    uoaIdentity: actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }).actionContext.uoaIdentity,
    uoaConfigured: true,
    readTeamName: async () => { throw new UoaRosterUnavailableError('simulated UOA outage') },
  }), UoaRosterUnavailableError, 'UOA label outages remain typed for the shared HTTP mapper')
  let crossTeamLabelReads = 0
  const otherTeamBell = await listUserAlerts(s.prisma, {
    organizationId: s.organizationId,
    teamId: s.otherTeamId,
    userId: s.owner.id,
    currentAuthority: {
      ...ownerAuthority,
      selectedTeamId: s.otherTeamId,
      selectedExternalTeamId: s.otherExternalTeamId,
      externalTeamIds: [s.otherExternalTeamId],
      localTeamIds: [s.otherTeamId],
    },
    uoaIdentity: {
      ...actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }).actionContext.uoaIdentity!,
      teamId: s.otherExternalTeamId,
    },
    uoaConfigured: true,
    readTeamName: async () => {
      crossTeamLabelReads += 1
      return 'Wrong team'
    },
  })
  assert.equal(otherTeamBell.data.some((row) => row.kind === 'deep_crm_tools_changed'), false,
    'a selected sibling team cannot surface this DeepCRM alert')
  assert.equal(crossTeamLabelReads, 0, 'no cross-team label read is attempted')
  const adminBell = await listUserAlerts(s.prisma, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.admin.id,
    currentAuthority: {
      ...ownerAuthority, userId: s.admin.id, organizationRole: 'admin',
    },
    uoaIdentity: actorFor(s, s.admin, { orgRole: 'admin', teamRole: 'admin' }).actionContext.uoaIdentity,
    uoaConfigured: true,
    readTeamName: liveTeamName,
  })
  assert.equal(adminBell.data.some((row) => row.kind === 'deep_crm_tools_changed'), true,
    'owners and admins both receive the protected-tool management doorway')

  // The About tab: the same rows by DeepCRM group, in DeepCRM's order, no agent.
  const groups = await app.inject({ method: 'GET', url: '/api/integrations/products/deep-crm/tool-groups' })
  assert.equal(groups.statusCode, 200, groups.body)
  const read = DeepCrmToolGroupsResponseSchema.parse(groups.json().data)
  assert.equal(read.team?.teamId, s.teamId)
  assert.equal(read.team?.teamName, 'Sales EMEA (current UOA name)')
  assert.deepEqual(read.team?.counts, { tools: 6, explicit: 3 })
  assert.deepEqual(read.team?.groups.map((group) => [group.id, group.counts.tools, group.counts.explicit]), [
    ['schema', 1, 0], ['records', 3, 1], ['search-quality', 2, 2],
  ])
})

withDeepCrmSeed('the About tab\'s group read is empty for a team whose tools were never read', async (s) => {
  const { app, deps } = routeApp(s, actorFor(s, s.member, { orgRole: 'member', teamRole: 'member' }))
  registerIntegrationProductRoutes(app, deps)
  const groups = await app.inject({ method: 'GET', url: '/api/integrations/products/deep-crm/tool-groups' })
  assert.equal(groups.statusCode, 200, groups.body)
  assert.deepEqual(groups.json().data, { team: null })
})
