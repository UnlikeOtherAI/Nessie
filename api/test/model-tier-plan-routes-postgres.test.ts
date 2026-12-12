import assert from 'node:assert/strict'
import test from 'node:test'

import { ModelConfigSchema } from '@nessie/config'

import Fastify, { type FastifyReply } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  BUILT_IN_MODEL_TIER_PLAN,
  MODEL_TIER_PLAN_SETTING_KEY,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
  type ModelResidencySettings,
  type ModelTierOffers,
  type ModelTierPlan,
  type ModelTierPlanSettings,
} from '@nessie/schemas'
import { ledgerAgentEndpoint } from '@nessie/runtime'
import { resolveOrganisationModel } from '@nessie/team-admin'

import { registerModelResidencyRoutes } from '../src/routes/model-residency-routes.js'
import { registerModelTierPlanRoutes } from '../src/routes/model-tier-plan.js'
import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Model tiers, places and level access against a real database: the plan is
 * the one `installation_settings` row, the places and level access are
 * `ScopedSetting` rows written under the organisation's lock, and the tiers a
 * team is offered come from all three.
 * Ledger is stubbed at `fetch`, as the catalogue route tests stub it.
 *
 * The plan's row has no tenant column: it is the one global row in this
 * suite, so cleanup removes it, and no other suite writes that key.
 */

const suite = 'd8f2'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const projectId = id('00000002')
const designId = id('00000003')
const salesId = id('00000004')
const foreignTeamId = id('00000005')
const otherOrgId = id('00000006')
const otherProjectId = id('00000007')
const otherTeamId = id('00000008')
const ownerId = id('00000010')
const adminId = id('00000011')
const memberId = id('00000012')
const operatorId = id('00000013')
/** An organisation member who is an admin of the Design team. */
const teamAdminId = id('00000014')
const userIds = [ownerId, adminId, memberId, operatorId, teamAdminId]
const organizationIds = [orgId, otherOrgId]
const teamIds = [designId, salesId, otherTeamId]
const salesAgentId = id('00000020')
const hiddenAgentId = id('00000021')

const dbTest = process.env.DATABASE_URL ? test : test.skip

type CatalogueEntry = { endpoints: string[]; id: string; kind: string; pricing?: Record<string, unknown>;
  service: { id: string; name: string } }

const priced = (input: number, output: number) =>
  ({ pricing: { currency: 'USD', input_price: input, output_price: output, unit: 'tokens' } })

const OPENAI_EU = { id: 'openai-eu', name: 'OpenAI (EU)' }
const catalogue: CatalogueEntry[] = [
  { id: 'gpt-6.1-terra', service: OPENAI_EU, ...priced(0.4, 3.3) },
  { id: 'claude-opus-5-5', service: { id: 'bedrock-eu', name: 'Amazon Bedrock (EU)' }, ...priced(5.5, 27.5) },
  { id: 'claude-haiku-5-5', service: { id: 'anthropic-us', name: 'Anthropic (US)' }, ...priced(1.1, 5.5) },
  { id: 'gpt-5-mini', service: { id: 'openai', name: 'OpenAI' }, ...priced(0.25, 2) },
  { id: 'deepseek-flash', service: { id: 'deepseek', name: 'DeepSeek' } },
// Each service is listed on the endpoint its agent turns go to (`ledgerAgentEndpoint`).
].map((entry) => ({ ...entry, endpoints: [ledgerAgentEndpoint(entry.service.id)], kind: 'service' }))

const actorFor = (userId: string, role: string, tenant = { organizationId: orgId, projectId, teamId: designId }):
  AuthorizedActionContext => ({
  actionContext: { requestId: `req-plan-${userId}`, teamId: parseTeamId(tenant.teamId) },
  actor: { actorId: userId, actorType: 'user', roles: [role] },
  tenant: {
    organizationId: parseOrganizationId(tenant.organizationId),
    projectId: parseProjectId(tenant.projectId),
    teamId: parseTeamId(tenant.teamId),
  },
} as AuthorizedActionContext)

const owner = actorFor(ownerId, 'owner')
const admin = actorFor(adminId, 'admin')
const member = actorFor(memberId, 'member')
const teamAdmin = actorFor(teamAdminId, 'member')
/** The Design team's admin while working in Sales: a team's own admin reaches only the team they work in. */
const teamAdminInSales = actorFor(teamAdminId, 'member', { organizationId: orgId, projectId, teamId: salesId })
/** The instance operator: `User.superAdmin`, and only a member of this organisation. */
const operator = actorFor(operatorId, 'member')

const cleanup = async (prisma: PrismaClient) => {
  await prisma.installationSetting.deleteMany({ where: { key: MODEL_TIER_PLAN_SETTING_KEY } })
  await prisma.auditLog.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.agent.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.teamMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.team.deleteMany({ where: { id: { in: teamIds } } })
  await prisma.project.deleteMany({ where: { id: { in: [projectId, otherProjectId] } } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } })
}

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.createMany({ data: [
    { id: orgId, name: `org-plan-${suite}` },
    { id: otherOrgId, name: `org-plan-other-${suite}` },
  ] })
  await prisma.user.createMany({ data: userIds.map((userId, index) => ({
    displayName: `Plan ${index}`, email: `plan-${suite}-${index}@test.local`, id: userId,
    superAdmin: userId === operatorId,
  })) })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: orgId, role: 'owner', userId: ownerId },
    { organizationId: orgId, role: 'admin', userId: adminId },
    { organizationId: orgId, role: 'member', userId: memberId },
    { organizationId: orgId, role: 'member', userId: operatorId },
    { organizationId: orgId, role: 'member', userId: teamAdminId },
  ] })
  await prisma.project.createMany({ data: [
    { id: projectId, name: `p-${suite}`, organizationId: orgId },
    { id: otherProjectId, name: `p-other-${suite}`, organizationId: otherOrgId },
  ] })
  await prisma.team.createMany({ data: [
    { id: designId, name: `Design ${suite}`, projectId },
    { id: salesId, name: `Sales ${suite}`, projectId },
    { id: otherTeamId, name: `Other ${suite}`, projectId: otherProjectId },
  ] })
  await prisma.teamMember.createMany({ data: [{ role: 'admin', teamId: designId, userId: teamAdminId }] })
  await prisma.agent.createMany({ data: [
    { id: salesAgentId, name: 'Sales agent', organizationId: orgId, teamId: salesId },
    { id: hiddenAgentId, name: 'Hidden agent', organizationId: orgId, teamId: salesId },
  ] })
}

type Body = {
  data: ModelTierPlanSettings & ModelResidencySettings & ModelTierOffers
  error: { code: string; details?: { residency?: string; tier?: string } }
}
type Call = (actor: AuthorizedActionContext, method: 'GET' | 'PUT', url: string, payload?: unknown) =>
  Promise<{ body: Body; status: number }>
type Harness = {
  config: RouteDeps['config']
  prisma: PrismaClient
  setCatalogue: (entries: CatalogueEntry[]) => void
  setLedgerDown: (down: boolean) => void
}

const withApp = async (run: (call: Call, context: Harness) => Promise<void>) => {
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  const originalFetch = globalThis.fetch
  const originalLedgerPublicUrl = process.env.LEDGER_PUBLIC_URL
  let ledgerDown = false
  let liveCatalogue = catalogue
  globalThis.fetch = (async () => ledgerDown
    ? new Response('unavailable', { status: 502 })
    : new Response(JSON.stringify({ data: liveCatalogue }), {
      headers: { 'Content-Type': 'application/json' }, status: 200,
    })) as typeof fetch
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.example'
  let actor = owner
  const refuse = (reply: FastifyReply, message: string) => {
    void reply.code(403).send({ error: { code: 'FORBIDDEN', message } })
    return false
  }
  // The deployment's model is OpenAI's default, hosted in the United States.
  const config = { model: ModelConfigSchema.parse({
    apiKey: 'lk_test', baseUrl: 'https://ledger.example/v1/openai', provider: 'openai',
  }) } as RouteDeps['config']
  const deps = {
    config,
    isAgentAccessibleToActor: async (_context: AuthorizedActionContext, agentId: string) => agentId !== hiddenAgentId,
    ledgerIdentity: null,
    prisma,
    requireActorContext: () => actor,
    requireOrgAdmin: (context: AuthorizedActionContext, reply: FastifyReply) =>
      (context.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin')
        || refuse(reply, 'Owner or admin access required'),
    requireSuperAdmin: async (context: AuthorizedActionContext, reply: FastifyReply) => {
      if (context.actor.actorType === 'user') {
        const user = await prisma.user.findUnique({
          select: { superAdmin: true }, where: { id: context.actor.actorId },
        })
        if (user?.superAdmin) return true
      }
      return refuse(reply, 'Super-admin access required')
    },
    requireUserActor: (context: AuthorizedActionContext) => context.actor.actorType === 'user',
  } as unknown as RouteDeps
  try {
    await cleanup(prisma)
    await seed(prisma)
    registerModelTierPlanRoutes(app, deps)
    registerModelResidencyRoutes(app, deps)
    registerScopedSettingsRoutes(app, deps)
    await run(async (as, method, url, payload) => {
      actor = as
      const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) })
      return { body: response.json<Body>(), status: response.statusCode }
    }, {
      config,
      prisma,
      setCatalogue: (entries) => { liveCatalogue = entries },
      setLedgerDown: (down) => { ledgerDown = down },
    })
  } finally {
    await app.close()
    globalThis.fetch = originalFetch
    if (originalLedgerPublicUrl === undefined) delete process.env.LEDGER_PUBLIC_URL
    else process.env.LEDGER_PUBLIC_URL = originalLedgerPublicUrl
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

const PLAN = '/api/v1/inference/tier-plan'
const RESIDENCY = '/api/v1/inference/residency'
const REQUIRED = '/api/v1/inference/residency/required'
const ACCESS = '/api/v1/inference/level-access'
const TIERS = '/api/v1/inference/tiers'
const orgResidency = (teamId?: string) => `${RESIDENCY}?scope=organization${teamId ? `&teamId=${teamId}` : ''}`
const teamResidency = (teamId: string) => `${RESIDENCY}?scope=team&teamId=${teamId}`

const withLadders = (ladders: Partial<ModelTierPlan['ladders']>, extra: Partial<ModelTierPlan> = {}): ModelTierPlan =>
  ({ ...BUILT_IN_MODEL_TIER_PLAN, ...extra, ladders: { ...BUILT_IN_MODEL_TIER_PLAN.ladders, ...ladders } })
const GLOBAL_LADDER: ModelTierPlan['ladders']['global'] = [
  // One model may serve several tiers at different efforts.
  { effort: 'low', model: 'gpt-5-mini', provider: 'openai', tier: 'low' },
  { deepEffort: 'xhigh', effort: 'high', model: 'gpt-5-mini', provider: 'openai', tier: 'high' },
]
const EU_LADDER: ModelTierPlan['ladders']['eu'] = [
  { effort: 'high', model: 'gpt-6.1-terra', provider: 'openai-eu', tier: 'high' },
  { effort: 'max', model: 'claude-opus-5-5', provider: 'bedrock-eu', tier: 'ultra' },
]
const US_LADDER: ModelTierPlan['ladders']['us'] = [
  { deepEffort: 'max', effort: 'xhigh', model: 'claude-haiku-5-5', provider: 'anthropic-us', tier: 'medium' },
]
const FULL_PLAN = withLadders({ eu: EU_LADDER, global: GLOBAL_LADDER, us: US_LADDER }, { creditsPerUsd: 1300 })

dbTest('only the instance operator reads and writes the plan; the built-in plan answers until one is saved', async () => {
  await withApp(async (call) => {
    for (const actor of [owner, admin, member]) {
      assert.equal((await call(actor, 'GET', PLAN)).status, 403)
      assert.equal((await call(actor, 'PUT', PLAN, { value: null })).status, 403)
    }
    const read = await call(operator, 'GET', PLAN)
    assert.equal(read.status, 200)
    assert.equal(read.body.data.saved, false)
    assert.deepEqual(read.body.data.value, BUILT_IN_MODEL_TIER_PLAN)
    assert.deepEqual(read.body.data.deploymentDefault, { hostingRegion: 'us', model: 'gpt-5-mini', provider: 'openai' })
    assert.equal(read.body.data.catalogueError, null)
    // A region-locked service shows the region it promises.
    assert.deepEqual(read.body.data.choices?.map((choice) => `${choice.provider}:${choice.hostingRegion}`).sort(), [
      'anthropic-us:us', 'bedrock-eu:eu', 'deepseek:cn', 'openai-eu:eu', 'openai:us',
    ])
    // Anywhere has no ladder: the deployment default, as Medium. The regions have nothing.
    assert.deepEqual(read.body.data.preview.global.map((offer) => [offer.tier, offer.model, offer.displayName]),
      [['medium', 'gpt-5-mini', 'gpt-5-mini']])
    assert.deepEqual(read.body.data.preview.eu, [])
    assert.deepEqual(read.body.data.preview.us, [])
  })
})

dbTest('a plan is saved, refused by its rules and the live catalogue, and removed', async (t) => {
  await withApp(async (call, { prisma, setCatalogue, setLedgerDown }) => {
    const saved = await call(operator, 'PUT', PLAN, { value: { ...FULL_PLAN, referenceCredits: 10_000 } })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.data.saved, true)
    assert.deepEqual(saved.body.data.preview.global.map((offer) => [offer.tier, offer.effort, offer.deepEffort]),
      [['low', 'low', undefined], ['high', 'high', 'xhigh']])
    assert.ok(saved.body.data.preview.global.every((offer) => offer.estimate !== null))
    assert.deepEqual(saved.body.data.preview.eu.map((offer) => offer.providerDisplayName),
      ['OpenAI (EU)', 'Amazon Bedrock (EU)'])

    const audit = await prisma.auditLog.findFirst({ where: { action: 'inference.model_tier_plan.updated',
      organizationId: orgId } })
    assert.deepEqual(audit?.metadata, { conversionSet: true, saved: true, tierCounts: { eu: 2, global: 2, us: 1 } })
    assert.ok(!JSON.stringify(audit?.metadata).includes('gpt'), 'no model names in the audit')

    await t.test('refusals carry their code, place and tier', async () => {
      const duplicate = await call(operator, 'PUT', PLAN, {
        value: withLadders({ global: [...GLOBAL_LADDER, { ...GLOBAL_LADDER[0]!, effort: 'max' }] }),
      })
      assert.equal(duplicate.status, 400)
      assert.equal(duplicate.body.error.code, 'MODEL_TIER_PLAN_DUPLICATE_TIER')
      assert.deepEqual(duplicate.body.error.details, { residency: 'global', tier: 'low' })

      // A vendor's ordinary service promises no region, so it is refused in one.
      const outside = await call(operator, 'PUT', PLAN, {
        value: withLadders({ eu: [{ effort: 'none', model: 'gpt-5-mini', provider: 'openai', tier: 'medium' }] }),
      })
      assert.equal(outside.status, 400)
      assert.equal(outside.body.error.code, 'MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY')
      assert.deepEqual(outside.body.error.details, { residency: 'eu', tier: 'medium' })
      const otherRegion = await call(operator, 'PUT', PLAN, {
        value: withLadders({ us: [{ effort: 'high', model: 'gpt-6.1-terra', provider: 'openai-eu', tier: 'high' }] }),
      })
      assert.equal(otherRegion.body.error.code, 'MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY')

      const flatDeep = await call(operator, 'PUT', PLAN, {
        value: withLadders({ global: [{ ...GLOBAL_LADDER[1]!, deepEffort: 'high' }] }),
      })
      assert.equal(flatDeep.status, 400)
      assert.equal(flatDeep.body.error.code, 'MODEL_TIER_PLAN_DEEP_NOT_ABOVE_STANDARD')
      assert.deepEqual(flatDeep.body.error.details, { residency: 'global', tier: 'high' })

      const unknown = await call(operator, 'PUT', PLAN, {
        value: withLadders({ global: [{ effort: 'medium', model: 'gpt-9', provider: 'openai', tier: 'ultra' }] }),
      })
      assert.equal(unknown.status, 400)
      assert.equal(unknown.body.error.code, 'MODEL_TIER_PLAN_MODEL_UNAVAILABLE')
      assert.deepEqual(unknown.body.error.details, { residency: 'global', tier: 'ultra' })
    })

    await t.test('an unchanged assignment passes after its model was withdrawn; a change needs Ledger', async () => {
      setCatalogue(catalogue.filter((entry) => entry.id !== 'gpt-5-mini'))
      const kept = await call(operator, 'PUT', PLAN, {
        value: withLadders({ global: GLOBAL_LADDER.map((entry) => ({ ...entry, effort: 'medium' as const })) }),
      })
      assert.equal(kept.status, 200)
      // The withdrawn model is not offered, though it stays saved.
      assert.deepEqual(kept.body.data.preview.global, [])
      assert.equal(kept.body.data.value.ladders.global.length, 2)
      setCatalogue(catalogue)

      setLedgerDown(true)
      const down = await call(operator, 'PUT', PLAN, {
        value: withLadders({ eu: [{ effort: 'medium', model: 'gpt-6.1-terra', provider: 'openai-eu', tier: 'max' }] }),
      })
      assert.equal(down.status, 503)
      assert.equal(down.body.error.code, 'LEDGER_MODEL_CATALOG_REQUEST_FAILED')
      const read = await call(operator, 'GET', PLAN)
      assert.equal(read.body.data.choices, null)
      assert.equal(read.body.data.value.ladders.global[0]?.model, 'gpt-5-mini', 'nothing was written')
      setLedgerDown(false)
    })

    const removed = await call(operator, 'PUT', PLAN, { value: null })
    assert.equal(removed.status, 200)
    assert.equal(removed.body.data.saved, false)
    assert.equal(await prisma.installationSetting.count({ where: { key: MODEL_TIER_PLAN_SETTING_KEY } }), 0)
  })
})

dbTest('the organisation’s place is the default; a team chooses any place; the switch requires the organisation’s', async () => {
  await withApp(async (call, { prisma }) => {
    await call(operator, 'PUT', PLAN, { value: FULL_PLAN })
    assert.equal((await call(member, 'GET', orgResidency())).status, 403)
    assert.equal((await call(member, 'GET', teamResidency(designId))).status, 403)
    assert.equal((await call(member, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu' })).status, 403)
    assert.equal((await call(admin, 'GET', teamResidency(foreignTeamId))).status, 404)
    assert.equal((await call(admin, 'GET', teamResidency(otherTeamId))).status, 404)
    assert.equal((await call(admin, 'GET', `${RESIDENCY}?scope=team`)).status, 400)
    // A team's own admin reaches their working team only, and never the organisation's choices.
    assert.equal((await call(teamAdmin, 'GET', orgResidency(designId))).status, 403)
    assert.equal((await call(teamAdminInSales, 'GET', teamResidency(designId))).status, 403)
    assert.equal((await call(teamAdmin, 'PUT', REQUIRED, { required: true })).status, 403)

    const initial = await call(owner, 'GET', orgResidency(designId))
    assert.equal(initial.status, 200)
    assert.deepEqual(initial.body.data.organisation, {
      chosen: false, levelAccess: Object.fromEntries(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
        .map((tier) => [tier, 'everyone'])), required: false, value: 'global',
    })
    assert.deepEqual({ ...initial.body.data.team, effectiveLevelAccess: undefined }, {
      effective: 'global', effectiveLevelAccess: undefined, levelAccess: {}, source: 'organisation_default',
      value: null,
    })
    assert.deepEqual(initial.body.data.surchargePercent, { eu: 10, global: 0, us: 10 })
    assert.deepEqual(initial.body.data.canEdit, { organisation: true, team: true })
    assert.deepEqual(initial.body.data.impact, {
      agentsOnLevel: { medium: 2 }, teamsElsewhere: 0, teamsStricterLevels: 0, teamsWithOwnPlace: 0,
    })
    assert.deepEqual(initial.body.data.teamAgentsOnLevel, {})
    assert.equal(initial.body.data.ladders.eu.length, 2)

    // The team's own admin, in their own team: the team's place, no organisation counts.
    const ownTeam = await call(teamAdmin, 'GET', teamResidency(designId))
    assert.equal(ownTeam.status, 200)
    assert.deepEqual(ownTeam.body.data.canEdit, { organisation: false, team: true })
    assert.equal(ownTeam.body.data.impact, null)
    assert.equal((await call(teamAdmin, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu' })).status, 403)

    const organisation = await call(admin, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu' })
    assert.equal(organisation.status, 200)
    assert.equal(organisation.body.data.organisation.value, 'eu')
    assert.equal(organisation.body.data.organisation.chosen, true)
    assert.equal(organisation.body.data.team, null)

    // With the switch off a team may choose a place wider than its organisation's.
    const wider = await call(teamAdmin, 'PUT', RESIDENCY, { scope: 'team', teamId: designId, value: 'global' })
    assert.equal(wider.status, 200, JSON.stringify(wider.body))
    assert.deepEqual([wider.body.data.team?.value, wider.body.data.team?.effective, wider.body.data.team?.source],
      ['global', 'global', 'team'])
    await call(admin, 'PUT', RESIDENCY, { scope: 'team', teamId: salesId, value: 'eu' })
    const counted = await call(owner, 'GET', orgResidency())
    assert.deepEqual({ ...counted.body.data.impact, agentsOnLevel: undefined }, {
      agentsOnLevel: undefined, teamsElsewhere: 1, teamsStricterLevels: 0, teamsWithOwnPlace: 2,
    })

    // Switch on: every team runs in the organisation's place; the team's own row is kept and ignored.
    const on = await call(owner, 'PUT', REQUIRED, { required: true })
    assert.equal(on.status, 200)
    assert.equal(on.body.data.organisation.required, true)
    assert.deepEqual([on.body.data.team?.value, on.body.data.team?.effective, on.body.data.team?.source],
      ['global', 'eu', 'organisation_required'])
    assert.equal(on.body.data.canEdit.team, false)
    const locks = await prisma.scopedSetting.findMany({
      select: { key: true, locked: true }, where: { organizationId: orgId, scope: 'organization' },
    })
    assert.deepEqual(locks.map((row) => `${row.key}:${row.locked}`).sort(),
      ['inference.levelAccess:true', 'inference.residency:true'], 'the switch locks both keys together')
    for (const payload of [
      { scope: 'team', teamId: designId, value: 'us' },
      { scope: 'team', teamId: designId, value: null },
    ]) {
      const refused = await call(teamAdmin, 'PUT', RESIDENCY, payload)
      assert.equal(refused.status, 409)
      assert.equal(refused.body.error.code, 'SETTING_LOCKED_ABOVE')
    }
    // The organisation's own place still moves while the switch is on, and the switch stays on.
    const moved = await call(owner, 'PUT', RESIDENCY, { scope: 'organization', value: 'us' })
    assert.equal(moved.body.data.organisation.required, true)
    assert.equal((await call(teamAdmin, 'GET', teamResidency(designId))).body.data.team?.effective, 'us')

    // Switch off: the team's saved choice comes back.
    const off = await call(owner, 'PUT', REQUIRED, { required: false })
    assert.deepEqual([off.body.data.team?.effective, off.body.data.team?.source], ['global', 'team'])
    const audit = await prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' },
      where: { action: 'inference.model_residency.required_updated', organizationId: orgId } })
    assert.deepEqual(audit.map((row) => row.metadata), [{ required: true }, { required: false }])

    for (const key of ['inference.residency', 'inference.levelAccess']) {
      const generic = await call(owner, 'PUT', `/api/v1/workflows/settings/scoped/${key}`, {
        scope: 'organization', value: 'global',
      })
      assert.equal(generic.status, 400)
      assert.equal(generic.body.error.code, 'SETTING_KEY_RESERVED')
    }
  })
})

dbTest('a place this installation has no model for cannot be chosen, by the organisation or a team', async () => {
  await withApp(async (call) => {
    await call(operator, 'PUT', PLAN, { value: withLadders({ eu: EU_LADDER }) })
    for (const payload of [
      { scope: 'organization', value: 'us' },
      { scope: 'team', teamId: designId, value: 'us' },
    ]) {
      const refused = await call(owner, 'PUT', RESIDENCY, payload)
      assert.equal(refused.status, 409)
      assert.equal(refused.body.error.code, 'MODEL_RESIDENCY_UNAVAILABLE')
    }
    const read = await call(owner, 'GET', orgResidency())
    assert.deepEqual(read.body.data.ladders.us, [])
    assert.equal(read.body.data.organisation.chosen, false)
    // Clearing is always allowed.
    assert.equal((await call(owner, 'PUT', RESIDENCY, { scope: 'organization', value: null })).status, 200)
    assert.equal((await call(owner, 'PUT', RESIDENCY, { scope: 'team', teamId: designId, value: null })).status, 200)
  })
})

dbTest('level access: the organisation sets it, a team only stricter, and one level always stays open', async () => {
  await withApp(async (call, { prisma }) => {
    await call(operator, 'PUT', PLAN, { value: FULL_PLAN })
    const set = (actor: AuthorizedActionContext, payload: Record<string, unknown>) =>
      call(actor, 'PUT', ACCESS, payload)
    assert.equal((await set(member, { scope: 'organization', tier: 'high', access: 'admins' })).status, 403)
    assert.equal((await set(teamAdmin, { scope: 'organization', tier: 'high', access: 'admins' })).status, 403)

    const organisation = await set(admin, { scope: 'organization', teamId: designId, tier: 'high', access: 'admins' })
    assert.equal(organisation.status, 200)
    assert.equal(organisation.body.data.organisation.levelAccess.high, 'admins')
    assert.equal(organisation.body.data.team?.effectiveLevelAccess.high, 'admins')

    const looser = await set(teamAdmin, { scope: 'team', teamId: designId, tier: 'high', access: 'everyone' })
    assert.equal(looser.status, 409)
    assert.equal(looser.body.error.code, 'MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION')
    const stricter = await set(teamAdmin, { scope: 'team', teamId: designId, tier: 'low', access: 'no_one' })
    assert.equal(stricter.status, 200)
    assert.deepEqual(stricter.body.data.team?.levelAccess, { low: 'no_one' })
    // Design runs Anywhere, which offers Low and High: closing High too would leave nothing.
    const last = await set(teamAdmin, { scope: 'team', teamId: designId, tier: 'high', access: 'no_one' })
    assert.equal(last.status, 409)
    assert.equal(last.body.error.code, 'MODEL_LEVEL_ACCESS_LAST_LEVEL')
    const orgLast = await set(owner, { scope: 'organization', tier: 'low', access: 'no_one' })
    assert.equal(orgLast.status, 200)
    const orgNone = await set(owner, { scope: 'organization', tier: 'high', access: 'no_one' })
    assert.equal(orgNone.body.error.code, 'MODEL_LEVEL_ACCESS_LAST_LEVEL')
    // Everyone at the organisation is stored as no choice at all.
    await set(owner, { scope: 'organization', tier: 'low', access: 'everyone' })
    const stored = await prisma.scopedSetting.findFirst({ where: { key: 'inference.levelAccess', organizationId: orgId,
      scope: 'organization' } })
    assert.deepEqual(stored?.value, { high: 'admins' })

    const impact = await call(owner, 'GET', orgResidency())
    assert.equal(impact.body.data.impact?.teamsStricterLevels, 1)

    // With the switch on, the team's values are ignored and its writes refused.
    await call(owner, 'PUT', REQUIRED, { required: true })
    const locked = await set(teamAdmin, { scope: 'team', teamId: designId, tier: 'low', access: null })
    assert.equal(locked.status, 409)
    assert.equal(locked.body.error.code, 'SETTING_LOCKED_ABOVE')
    const ignored = await call(owner, 'GET', orgResidency(designId))
    assert.equal(ignored.body.data.team?.effectiveLevelAccess.low, 'everyone')
    await call(owner, 'PUT', REQUIRED, { required: false })
    assert.equal((await set(teamAdmin, { scope: 'team', teamId: designId, tier: 'low', access: null })).status, 200)
    const audit = await prisma.auditLog.findFirst({ where: { action: 'inference.model_level_access.updated',
      organizationId: orgId }, orderBy: { createdAt: 'desc' } })
    assert.deepEqual(audit?.metadata, { access: null, scope: 'team', teamId: designId, tier: 'low' })
  })
})

dbTest('members are offered their team’s tiers with who may choose each, and every run resolves inside the place', async () => {
  await withApp(async (call, { config, prisma }) => {
    // Nothing chosen: Anywhere, on the deployment default — as before tiers existed.
    const anywhere = await call(member, 'GET', TIERS)
    assert.equal(anywhere.status, 200)
    assert.deepEqual(anywhere.body.data, {
      referenceCredits: null,
      residency: 'global',
      residencySource: 'organisation_default',
      surchargePercent: 0,
      tiers: [{ access: 'everyone', displayName: 'gpt-5-mini', effort: 'medium', estimate: null, model: 'gpt-5-mini',
        provider: 'openai', providerDisplayName: 'OpenAI', selectable: true, tier: 'medium' }],
    })

    await call(operator, 'PUT', PLAN, { value: FULL_PLAN })
    await call(owner, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu' })
    await call(admin, 'PUT', RESIDENCY, { scope: 'team', teamId: salesId, value: 'us' })
    await call(owner, 'PUT', ACCESS, { scope: 'organization', tier: 'ultra', access: 'admins' })

    // Design follows the organisation (EU only); an agent in Sales answers for Sales (US only).
    const design = await call(member, 'GET', TIERS)
    assert.equal(design.body.data.residency, 'eu')
    assert.equal(design.body.data.residencySource, 'organisation_default')
    assert.equal(design.body.data.surchargePercent, 10)
    assert.deepEqual(design.body.data.tiers.map((offer) => [offer.tier, offer.access, offer.selectable]),
      [['high', 'everyone', true], ['ultra', 'admins', false]])
    assert.equal(design.body.data.referenceCredits, 1000)
    // Admins are the organisation's and the team's own owners and admins.
    for (const actor of [admin, teamAdmin]) {
      assert.deepEqual((await call(actor, 'GET', TIERS)).body.data.tiers.map((offer) => offer.selectable), [true, true])
    }
    const sales = await call(member, 'GET', `${TIERS}?agentId=${salesAgentId}`)
    assert.equal(sales.body.data.residency, 'us')
    assert.equal(sales.body.data.residencySource, 'team')
    assert.deepEqual(sales.body.data.tiers.map((offer) => [offer.tier, offer.deepEffort]), [['medium', 'max']])
    assert.equal((await call(member, 'GET', `${TIERS}?agentId=${hiddenAgentId}`)).status, 404)

    // No one: the level is not offered, and an agent on it runs on the nearest offered level below.
    await call(owner, 'PUT', ACCESS, { scope: 'organization', tier: 'ultra', access: 'no_one' })
    assert.deepEqual((await call(member, 'GET', TIERS)).body.data.tiers.map((offer) => offer.tier), ['high'])
    const target = { config: config.model, levelAccess: 'apply' as const, organizationId: orgId }
    const onUltra = await resolveOrganisationModel(prisma, { ...target, teamId: designId, thinking: null, tier: 'ultra' })
    assert.deepEqual(onUltra, {
      effort: 'high', kind: 'assigned', levelEffort: 'high', model: 'gpt-6.1-terra', provider: 'openai-eu',
      residency: 'eu', tier: 'high',
    })
    // Deep thinking on Sales' Medium runs at its Deep.
    const deep = await resolveOrganisationModel(prisma, { ...target, teamId: salesId, thinking: 'deep', tier: 'low' })
    assert.equal((deep as { effort: string }).effort, 'max')
    // With the US ladder emptied, Sales has no model: the default's ordinary OpenAI service promises no region.
    await call(operator, 'PUT', PLAN, { value: withLadders({ eu: EU_LADDER, global: GLOBAL_LADDER }) })
    assert.deepEqual(await resolveOrganisationModel(prisma, { ...target, teamId: salesId, tier: 'max' }),
      { kind: 'unavailable', residency: 'us' })
    assert.deepEqual((await call(member, 'GET', `${TIERS}?agentId=${salesAgentId}`)).body.data, {
      referenceCredits: null, residency: 'us', residencySource: 'team', surchargePercent: 10, tiers: [],
    })
    // An empty Anywhere ladder falls back to the deployment default.
    await call(operator, 'PUT', PLAN, { value: withLadders({ eu: EU_LADDER }) })
    assert.deepEqual(await resolveOrganisationModel(prisma, {
      ...target, organizationId: otherOrgId, teamId: otherTeamId, tier: 'ultra',
    }), { kind: 'deployment_default', model: 'gpt-5-mini', provider: 'openai', residency: 'global' })
  })
})
