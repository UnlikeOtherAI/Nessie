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
import { resolveOrganisationModel } from '@nessie/team-admin'

import { registerModelTierPlanRoutes } from '../src/routes/model-tier-plan.js'
import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Model tiers and residency against a real database: the plan is the one
 * `installation_settings` row, the residency is `ScopedSetting` rows written
 * under their advisory lock, and the tiers a team is offered come from both.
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
const userIds = [ownerId, adminId, memberId, operatorId]
const organizationIds = [orgId, otherOrgId]
const teamIds = [designId, salesId, otherTeamId]
const salesAgentId = id('00000020')
const hiddenAgentId = id('00000021')

const dbTest = process.env.DATABASE_URL ? test : test.skip

type CatalogueEntry = { endpoints: string[]; id: string; kind: string; pricing?: Record<string, unknown>;
  service: { id: string; name: string } }

const priced = (input: number, output: number) =>
  ({ pricing: { currency: 'USD', input_price: input, output_price: output, unit: 'tokens' } })

const MISTRAL = { id: 'mistral', name: 'Mistral' }
const catalogue: CatalogueEntry[] = [
  { id: 'ministral-8b-2512', service: MISTRAL, ...priced(0.1, 0.1) },
  { id: 'mistral-small-2603', service: MISTRAL, ...priced(0.2, 0.6) },
  { id: 'mistral-large-4-0', service: MISTRAL, ...priced(2, 6) },
  { id: 'gpt-5-mini', service: { id: 'openai', name: 'OpenAI' }, ...priced(0.25, 2) },
  { id: 'deepseek-flash', service: { id: 'deepseek', name: 'DeepSeek' } },
// OpenAI's agent turns go to Responses (`ledgerAgentEndpoint`); every other service's to chat/completions.
].map((entry) => ({
  ...entry, endpoints: [entry.service.id === 'openai' ? 'responses' : 'chat/completions'], kind: 'service',
}))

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
/** The instance operator: `User.superAdmin`, and only a member of this organisation. */
const operator = actorFor(operatorId, 'member')

const cleanup = async (prisma: PrismaClient) => {
  await prisma.installationSetting.deleteMany({ where: { key: MODEL_TIER_PLAN_SETTING_KEY } })
  await prisma.auditLog.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.agent.deleteMany({ where: { organizationId: { in: organizationIds } } })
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

const PLAN = '/api/inference/tier-plan'
const RESIDENCY = '/api/inference/residency'
const TIERS = '/api/inference/tiers'
const orgResidency = `${RESIDENCY}?scope=organization`
const teamResidency = (teamId: string) => `${RESIDENCY}?scope=team&teamId=${teamId}`

const withLadders = (ladders: Partial<ModelTierPlan['ladders']>, extra: Partial<ModelTierPlan> = {}): ModelTierPlan =>
  ({ ...BUILT_IN_MODEL_TIER_PLAN, ...extra, ladders: { ...BUILT_IN_MODEL_TIER_PLAN.ladders, ...ladders } })
const GLOBAL_LADDER: ModelTierPlan['ladders']['global'] = [
  // One model may serve several tiers at different efforts.
  { effort: 'low', model: 'gpt-5-mini', provider: 'openai', tier: 'low' },
  { effort: 'high', model: 'gpt-5-mini', provider: 'openai', tier: 'high' },
]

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
    assert.deepEqual(read.body.data.choices?.map((choice) => `${choice.provider}:${choice.hostingRegion}`).sort(), [
      'deepseek:cn', 'mistral:eu', 'mistral:eu', 'mistral:eu', 'openai:us',
    ])
    // Anywhere has no ladder: the deployment default, as Medium. The others are Mistral, named from the catalogue.
    assert.deepEqual(read.body.data.preview.global.map((offer) => [offer.tier, offer.model, offer.displayName]),
      [['medium', 'gpt-5-mini', 'gpt-5-mini']])
    assert.equal(read.body.data.preview.eu.length, 6)
    assert.equal(read.body.data.preview.eu_us[0]?.providerDisplayName, 'Mistral')
  })
})

dbTest('a plan is saved, refused by its rules and the live catalogue, and removed', async (t) => {
  await withApp(async (call, { prisma, setCatalogue, setLedgerDown }) => {
    const saved = await call(operator, 'PUT', PLAN, {
      value: withLadders({ global: GLOBAL_LADDER }, { creditsPerUsd: 1300, referenceCredits: 10_000 }),
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.data.saved, true)
    assert.deepEqual(saved.body.data.preview.global.map((offer) => [offer.tier, offer.effort]),
      [['low', 'low'], ['high', 'high']])
    assert.ok(saved.body.data.preview.global.every((offer) => offer.estimate !== null))

    const audit = await prisma.auditLog.findFirst({ where: { action: 'inference.model_tier_plan.updated',
      organizationId: orgId } })
    assert.deepEqual(audit?.metadata, { conversionSet: true, saved: true, tierCounts: { eu: 6, eu_us: 6, global: 2 } })
    assert.ok(!JSON.stringify(audit?.metadata).includes('gpt'), 'no model names in the audit')

    await t.test('refusals carry their code, residency and tier', async () => {
      const duplicate = await call(operator, 'PUT', PLAN, {
        value: withLadders({ global: [...GLOBAL_LADDER, { ...GLOBAL_LADDER[0]!, effort: 'max' }] }),
      })
      assert.equal(duplicate.status, 400)
      assert.equal(duplicate.body.error.code, 'MODEL_TIER_PLAN_DUPLICATE_TIER')
      assert.deepEqual(duplicate.body.error.details, { residency: 'global', tier: 'low' })

      const outside = await call(operator, 'PUT', PLAN, {
        value: withLadders({ eu: [{ effort: 'none', model: 'deepseek-flash', provider: 'deepseek', tier: 'medium' }] }),
      })
      assert.equal(outside.status, 400)
      assert.equal(outside.body.error.code, 'MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY')
      assert.deepEqual(outside.body.error.details, { residency: 'eu', tier: 'medium' })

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
        value: withLadders({ global: [{ effort: 'medium', model: 'mistral-large-4-0', provider: 'mistral', tier: 'max' }] }),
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

dbTest('owners and admins set the organisation’s residency and a team narrows it, inside the tenant', async () => {
  await withApp(async (call) => {
    assert.equal((await call(member, 'GET', orgResidency)).status, 403)
    assert.equal((await call(member, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu' })).status, 403)
    assert.equal((await call(admin, 'GET', teamResidency(foreignTeamId))).status, 404)
    assert.equal((await call(admin, 'GET', teamResidency(otherTeamId))).status, 404)
    assert.equal((await call(admin, 'GET', `${RESIDENCY}?scope=team`)).status, 400)

    const initial = await call(owner, 'GET', teamResidency(designId))
    assert.equal(initial.status, 200)
    assert.deepEqual({ ...initial.body.data, ladders: undefined }, {
      effective: 'global', ladders: undefined, organisation: { locked: false, value: 'global' },
      own: { locked: false, value: null }, referenceCredits: null, scope: 'team', teamId: designId,
    })
    assert.equal(initial.body.data.ladders.eu.length, 6)

    const organisation = await call(admin, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu_us' })
    assert.equal(organisation.status, 200)
    assert.deepEqual(organisation.body.data.own, { locked: false, value: 'eu_us' })
    assert.equal(organisation.body.data.organisation, null)

    const wider = await call(admin, 'PUT', RESIDENCY, { scope: 'team', teamId: designId, value: 'global' })
    assert.equal(wider.status, 409)
    assert.equal(wider.body.error.code, 'MODEL_RESIDENCY_WIDER_THAN_ORGANISATION')

    const narrowed = await call(admin, 'PUT', RESIDENCY, { locked: true, scope: 'team', teamId: designId, value: 'eu' })
    assert.equal(narrowed.status, 200)
    assert.deepEqual(narrowed.body.data.own, { locked: false, value: 'eu' }, 'a team has no lock of its own')
    assert.equal(narrowed.body.data.effective, 'eu')

    // The organisation may narrow below a team's stored value; the team follows at read time.
    await call(admin, 'PUT', RESIDENCY, { scope: 'team', teamId: salesId, value: 'eu_us' })
    await call(owner, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu' })
    const sales = await call(admin, 'GET', teamResidency(salesId))
    assert.deepEqual(sales.body.data.own, { locked: false, value: 'eu_us' })
    assert.equal(sales.body.data.effective, 'eu')

    const audit = await call(owner, 'PUT', RESIDENCY, { locked: true, scope: 'organization', value: 'eu_us' })
    assert.equal(audit.status, 200)
    for (const payload of [
      { scope: 'team', teamId: designId, value: 'eu' },
      { scope: 'team', teamId: designId, value: null },
    ]) {
      const locked = await call(admin, 'PUT', RESIDENCY, payload)
      assert.equal(locked.status, 409)
      assert.equal(locked.body.error.code, 'SETTING_LOCKED_ABOVE')
    }
    // Under the lock the team's own row is ignored.
    assert.equal((await call(admin, 'GET', teamResidency(designId))).body.data.effective, 'eu_us')

    const generic = await call(owner, 'PUT', '/api/settings/scoped/inference.residency', {
      scope: 'organization', value: 'global',
    })
    assert.equal(generic.status, 400)
    assert.equal(generic.body.error.code, 'SETTING_KEY_RESERVED')
  })
})

dbTest('a residency this installation has no model for cannot be chosen', async () => {
  await withApp(async (call) => {
    await call(operator, 'PUT', PLAN, { value: withLadders({ eu: [] }) })
    const refused = await call(owner, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu' })
    assert.equal(refused.status, 409)
    assert.equal(refused.body.error.code, 'MODEL_RESIDENCY_UNAVAILABLE')
    const read = await call(owner, 'GET', orgResidency)
    assert.deepEqual(read.body.data.ladders.eu, [])
    assert.equal(read.body.data.own.value, null)
    // Clearing is always allowed.
    assert.equal((await call(owner, 'PUT', RESIDENCY, { scope: 'organization', value: null })).status, 200)
  })
})

dbTest('members are offered their team’s tiers, and every run resolves inside the residency', async () => {
  await withApp(async (call, { config, prisma }) => {
    // Nothing chosen: Anywhere, on the deployment default — as before tiers existed.
    const anywhere = await call(member, 'GET', TIERS)
    assert.equal(anywhere.status, 200)
    assert.deepEqual(anywhere.body.data, {
      referenceCredits: null,
      residency: 'global',
      tiers: [{ displayName: 'gpt-5-mini', effort: 'medium', estimate: null, model: 'gpt-5-mini', provider: 'openai',
        providerDisplayName: 'OpenAI', tier: 'medium' }],
    })

    await call(owner, 'PUT', RESIDENCY, { scope: 'organization', value: 'eu_us' })
    await call(admin, 'PUT', RESIDENCY, { scope: 'team', teamId: salesId, value: 'eu' })
    await call(operator, 'PUT', PLAN, { value: withLadders({ eu_us: GLOBAL_LADDER }, { creditsPerUsd: 1300 }) })

    // Design follows the organisation (EU and US); an agent in Sales answers for Sales (EU only).
    const design = await call(member, 'GET', TIERS)
    assert.equal(design.body.data.residency, 'eu_us')
    assert.deepEqual(design.body.data.tiers.map((offer) => offer.tier), ['low', 'high'])
    assert.equal(design.body.data.referenceCredits, 1000)
    const sales = await call(member, 'GET', `${TIERS}?agentId=${salesAgentId}`)
    assert.equal(sales.body.data.residency, 'eu')
    assert.equal(sales.body.data.tiers[0]?.displayName, 'ministral-8b-2512')
    assert.equal((await call(member, 'GET', `${TIERS}?agentId=${hiddenAgentId}`)).status, 404)

    const target = { config: config.model, organizationId: orgId }
    assert.deepEqual(await resolveOrganisationModel(prisma, { ...target, teamId: designId, tier: 'medium' }), {
      effort: 'low', kind: 'assigned', model: 'gpt-5-mini', provider: 'openai', residency: 'eu_us', tier: 'low',
    })
    // With the EU ladder emptied, Sales has no model: the US-hosted default is never admitted there.
    await call(operator, 'PUT', PLAN, { value: withLadders({ eu: [], eu_us: GLOBAL_LADDER }) })
    assert.deepEqual(await resolveOrganisationModel(prisma, { ...target, teamId: salesId, tier: 'max' }),
      { kind: 'unavailable', residency: 'eu' })
    assert.deepEqual((await call(member, 'GET', `${TIERS}?agentId=${salesAgentId}`)).body.data,
      { referenceCredits: null, residency: 'eu', tiers: [] })
    // An empty Anywhere ladder falls back to the deployment default.
    assert.deepEqual(await resolveOrganisationModel(prisma, {
      config: config.model, organizationId: otherOrgId, teamId: otherTeamId, tier: 'ultra',
    }), { kind: 'deployment_default', model: 'gpt-5-mini', provider: 'openai', residency: 'global' })
  })
})
