import assert from 'node:assert/strict'
import test from 'node:test'

import { ModelConfigSchema } from '@nessie/config'

import Fastify, { type FastifyReply } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  MODEL_TIERS_SETTING_KEY,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
  type EffectiveModelTiers,
  type InstallationModelTiersSettings,
  type ModelTiersSettings,
} from '@nessie/schemas'

import { ledgerAgentEndpoint } from '@nessie/runtime'

import { registerModelTierRoutes } from '../src/routes/model-tiers.js'
import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Simple model choices against a real database: the cascade (installation →
 * organisation → team, each level inheriting, overriding, clearing, and
 * refused under a lock above it) is `installation_settings` and
 * `ScopedSetting` rows and advisory locks, and the choices a level may map to
 * are the live catalogue less the `inference_models` / team availability rows
 * — none of which a fake client can show. Ledger is stubbed at `fetch`, as the
 * catalogue route tests stub it.
 *
 * The installation's row has no tenant column: it is the one global row in
 * this suite, so every test that needs it writes it, and cleanup removes it.
 * No other suite writes `installation_settings`, and the tests in one file run
 * one after another, so nothing else can see it change.
 */

const suite = 'c7e1'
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
const otherAdminId = id('00000014')
const userIds = [ownerId, adminId, memberId, operatorId, otherAdminId]
const organizationIds = [orgId, otherOrgId]
const teamIds = [designId, salesId, otherTeamId]
const salesAgentId = id('00000020')
const hiddenAgentId = id('00000021')

const OPENAI = 'ledger-openai'
const ANTHROPIC = 'anthropic'

const dbTest = process.env.DATABASE_URL ? test : test.skip

type CatalogueEntry = {
  endpoints: string[]
  id: string
  kind: string
  pricing?: Record<string, unknown>
  service: { id: string; name: string }
}

/** A published US dollar price a million tokens, as Ledger lists it. */
const priced = (input: number, output: number) =>
  ({ pricing: { currency: 'USD', input_price: input, output_price: output, unit: 'tokens' } })

const catalogue: CatalogueEntry[] = [
  { id: 'gpt-5-nano', service: { id: OPENAI, name: 'OpenAI' }, ...priced(0.05, 0.4) },
  { id: 'gpt-5-mini', service: { id: OPENAI, name: 'OpenAI' }, ...priced(0.25, 2) },
  // Switched off for the whole organisation.
  { id: 'claude-haiku', service: { id: ANTHROPIC, name: 'Anthropic' }, ...priced(15, 75) },
  // Switched off for Design only, and unpriced.
  { id: 'claude-sonnet', service: { id: ANTHROPIC, name: 'Anthropic' } },
// Each service is listed on the endpoint its agent turns go to (`ledgerAgentEndpoint`): Messages for Anthropic.
].map((entry) => ({ ...entry, endpoints: [ledgerAgentEndpoint(entry.service.id)], kind: 'service' }))

const actorFor = (
  userId: string,
  role: string,
  tenant = { organizationId: orgId, projectId, teamId: designId },
): AuthorizedActionContext => ({
  actionContext: { requestId: `req-tiers-${userId}`, teamId: parseTeamId(tenant.teamId) },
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
const otherAdmin = actorFor(otherAdminId, 'admin', {
  organizationId: otherOrgId, projectId: otherProjectId, teamId: otherTeamId,
})

const clearInstallation = (prisma: PrismaClient) =>
  prisma.installationSetting.deleteMany({ where: { key: MODEL_TIERS_SETTING_KEY } })

const cleanup = async (prisma: PrismaClient) => {
  await clearInstallation(prisma)
  await prisma.auditLog.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.agent.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.operationReceipt.deleteMany({
    where: { scopeKind: 'team_inference_model_availability', scopeId: { in: teamIds } },
  })
  await prisma.inferenceProvider.deleteMany({ where: { organizationId: { in: organizationIds } } })
  await prisma.team.deleteMany({ where: { id: { in: teamIds } } })
  await prisma.project.deleteMany({ where: { id: { in: [projectId, otherProjectId] } } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } })
}

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.createMany({
    data: [
      { id: orgId, name: `org-tiers-${suite}` },
      { id: otherOrgId, name: `org-tiers-other-${suite}` },
    ],
  })
  await prisma.user.createMany({
    data: userIds.map((userId, index) => ({
      displayName: `Tiers ${index}`,
      email: `tiers-${suite}-${index}@test.local`,
      id: userId,
      superAdmin: userId === operatorId,
    })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, role: 'owner', userId: ownerId },
      { organizationId: orgId, role: 'admin', userId: adminId },
      { organizationId: orgId, role: 'member', userId: memberId },
      { organizationId: orgId, role: 'member', userId: operatorId },
      { organizationId: otherOrgId, role: 'admin', userId: otherAdminId },
    ],
  })
  await prisma.project.createMany({
    data: [
      { id: projectId, name: `p-${suite}`, organizationId: orgId },
      { id: otherProjectId, name: `p-other-${suite}`, organizationId: otherOrgId },
    ],
  })
  await prisma.team.createMany({
    data: [
      { id: designId, name: `Design ${suite}`, projectId },
      { id: salesId, name: `Sales ${suite}`, projectId },
      { id: otherTeamId, name: `Other ${suite}`, projectId: otherProjectId },
    ],
  })
  await prisma.agent.createMany({
    data: [
      { id: salesAgentId, name: 'Sales agent', organizationId: orgId, teamId: salesId },
      { id: hiddenAgentId, name: 'Hidden agent', organizationId: orgId, teamId: salesId },
    ],
  })
  const provider = await prisma.inferenceProvider.create({
    data: {
      connectorKind: 'openai_compatible',
      createdByActorId: ownerId,
      displayName: 'Anthropic',
      organizationId: orgId,
      providerKey: ANTHROPIC,
      updatedByActorId: ownerId,
    },
  })
  await prisma.inferenceModel.create({
    data: {
      createdByActorId: ownerId,
      enabled: false,
      model: 'claude-haiku',
      organizationId: orgId,
      providerId: provider.id,
      updatedByActorId: ownerId,
    },
  })
  await disableForTeam(prisma, designId, ANTHROPIC, 'claude-sonnet')
}

const disableForTeam = (prisma: PrismaClient, teamId: string, provider: string, model: string) =>
  prisma.operationReceipt.create({
    data: {
      scopeKind: 'team_inference_model_availability',
      scopeId: teamId,
      operationKey: `${provider}\x1f${model}`,
      status: 'disabled',
      payload: { createdByActorId: adminId, enabled: false, model, provider, teamId, updatedByActorId: adminId },
    },
  })

/** Whichever of the four answers a call returns, loose enough to assert on. */
type Body = {
  data: ModelTiersSettings & EffectiveModelTiers & Omit<InstallationModelTiersSettings, 'choices'>
    & { settings: Array<{ value: unknown }> }
  error: { code: string; details?: { level?: number } }
}

type Call = (
  actor: AuthorizedActionContext,
  method: 'GET' | 'PUT',
  url: string,
  payload?: unknown,
) => Promise<{ body: Body; status: number }>

type Harness = {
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
      headers: { 'Content-Type': 'application/json' },
      status: 200,
    })) as typeof fetch
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.example'
  let actor = owner
  const refuse = (reply: FastifyReply, message: string) => {
    void reply.code(403).send({ error: { code: 'FORBIDDEN', message } })
    return false
  }
  const deps = {
    config: { model: ModelConfigSchema.parse({
      provider: 'openai', apiKey: 'lk_test', baseUrl: 'https://ledger.example/v1/openai',
    }) },
    isAgentAccessibleToActor: async (_context: AuthorizedActionContext, agentId: string) =>
      agentId !== hiddenAgentId,
    ledgerIdentity: null,
    prisma,
    requireActorContext: () => actor,
    requireOrgAdmin: (context: AuthorizedActionContext, reply: FastifyReply) =>
      (context.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin') || refuse(reply, 'Owner or admin access required'),
    // As `requireSuperAdmin` in `lib/server-context.ts`: the flag on the user
    // row, never the session's organisation role.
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
    registerModelTierRoutes(app, deps)
    registerScopedSettingsRoutes(app, deps)
    await run(async (as, method, url, payload) => {
      actor = as
      const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) })
      return { body: response.json<Body>(), status: response.statusCode }
    }, {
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

const SETTINGS = '/api/inference/model-tiers/settings'
const INSTALLATION = '/api/inference/model-tiers/installation'
const EFFECTIVE = '/api/inference/model-tiers'
const orgSettings = `${SETTINGS}?scope=organization`
const teamSettings = (teamId: string) => `${SETTINGS}?scope=team&teamId=${teamId}`
const tier = (level: number, provider: string, model: string, label: string | null = null) =>
  ({ label, level, model, provider })
type Tier = ReturnType<typeof tier>
const ladder = (...tiers: Tier[]) => ({ enabled: true, tiers })
/** An installation setup with no conversion, so nothing in it produces an estimate. */
const installationLadder = (tiers: Tier[], enabled = true) => ({
  creditsPerUsd: null as number | null,
  enabled,
  referenceCredits: 1000,
  tiers,
})
/** The plan's worked conversion: 1,300 credits to the dollar, estimates stated for 10,000. */
const converted = (tiers: Tier[], enabled = false) =>
  ({ ...installationLadder(tiers, enabled), creditsPerUsd: 1300, referenceCredits: 10_000 })
const pairs = (choices: Array<{ model: string; provider: string }> | null) =>
  (choices ?? []).map((choice) => `${choice.provider}/${choice.model}`).sort()

/** What `GET /api/inference/model-tiers` answers for a value in force. */
const effectiveOf = (value: { enabled: boolean; tiers: Tier[] } | null) => {
  const sorted = [...(value?.tiers ?? [])].sort((a, b) => a.level - b.level)
  return {
    enabled: value?.enabled ?? false,
    ladder: sorted.map((entry) => ({ ...entry, estimate: null })),
    referenceCredits: null,
    tiers: value?.enabled ? sorted : [],
  }
}

dbTest('owners and admins manage organisation and team ladders, retaining tenant boundaries', async () => {
  await withApp(async (call) => {
    assert.equal((await call(owner, 'GET', orgSettings)).status, 200)
    assert.equal((await call(admin, 'GET', orgSettings)).status, 200)
    assert.equal((await call(member, 'GET', orgSettings)).status, 403)
    assert.equal((await call(admin, 'PUT', SETTINGS, { scope: 'organization', value: null })).status, 200)

    assert.equal((await call(admin, 'GET', teamSettings(designId))).status, 200)
    assert.equal((await call(owner, 'GET', teamSettings(designId))).status, 200)
    assert.equal((await call(member, 'GET', teamSettings(designId))).status, 403)
    assert.equal((await call(member, 'PUT', SETTINGS, { scope: 'team', teamId: designId, value: null })).status, 403)

    const foreign = await call(admin, 'GET', teamSettings(foreignTeamId))
    assert.equal(foreign.status, 404)
    assert.equal(foreign.body.error.code, 'TEAM_NOT_FOUND')
    assert.equal((await call(admin, 'PUT', SETTINGS, {
      scope: 'team', teamId: foreignTeamId, value: null,
    })).status, 404)
    // Another organisation's team is as foreign as one that does not exist.
    assert.equal((await call(admin, 'GET', teamSettings(otherTeamId))).status, 404)
    assert.equal((await call(admin, 'GET', `${SETTINGS}?scope=team`)).status, 400)
  })
})

dbTest('the choices are the live pairs the scope may use', async () => {
  await withApp(async (call) => {
    const organization = await call(owner, 'GET', orgSettings)
    assert.deepEqual(organization.body.data, {
      above: { setAtScope: null, value: null },
      catalogueError: null,
      choices: organization.body.data.choices,
      own: { locked: false, value: null },
      resolved: { lockedAtScope: null, setAtScope: null, value: null },
      scope: 'organization',
      teamId: null,
    })
    assert.deepEqual(pairs(organization.body.data.choices), [
      'anthropic/claude-sonnet', 'ledger-openai/gpt-5-mini', 'ledger-openai/gpt-5-nano',
    ])

    const design = await call(admin, 'GET', teamSettings(designId))
    assert.equal(design.body.data.teamId, designId)
    assert.deepEqual(pairs(design.body.data.choices), ['ledger-openai/gpt-5-mini', 'ledger-openai/gpt-5-nano'])
  })
})

dbTest('a team inherits the organisation’s ladder, overrides it, and clears back to it', async () => {
  await withApp(async (call) => {
    const saved = await call(owner, 'PUT', SETTINGS, {
      scope: 'organization',
      value: ladder(tier(3, OPENAI, 'gpt-5-mini'), tier(1, OPENAI, 'gpt-5-nano')),
    })
    assert.equal(saved.status, 200)
    const organizationLadder = ladder(tier(1, OPENAI, 'gpt-5-nano'), tier(3, OPENAI, 'gpt-5-mini'))
    assert.deepEqual(saved.body.data.own, { locked: false, value: organizationLadder })
    assert.equal(saved.body.data.resolved.setAtScope, 'organization')
    assert.deepEqual(saved.body.data.above, { setAtScope: null, value: null })

    const inherited = await call(admin, 'GET', teamSettings(designId))
    assert.deepEqual(inherited.body.data.own, { locked: false, value: null })
    assert.deepEqual(inherited.body.data.resolved, {
      lockedAtScope: null, setAtScope: 'organization', value: organizationLadder,
    })
    assert.deepEqual(inherited.body.data.above, { setAtScope: 'organization', value: organizationLadder })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(organizationLadder))

    const teamLadder = ladder(tier(2, OPENAI, 'gpt-5-mini', 'Everyday'))
    const override = await call(admin, 'PUT', SETTINGS, {
      // `locked` means nothing at a team: there is no personal level below it.
      locked: true, scope: 'team', teamId: designId, value: teamLadder,
    })
    assert.equal(override.status, 200)
    assert.deepEqual(override.body.data.own, { locked: false, value: teamLadder })
    assert.equal(override.body.data.resolved.setAtScope, 'team')
    // What it would use with no row of its own is still the organisation's.
    assert.deepEqual(override.body.data.above, { setAtScope: 'organization', value: organizationLadder })

    // The member's session team is Design; an agent in Sales answers for Sales.
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(teamLadder))
    assert.deepEqual(
      (await call(member, 'GET', `${EFFECTIVE}?agentId=${salesAgentId}`)).body.data,
      effectiveOf(organizationLadder),
    )

    const cleared = await call(admin, 'PUT', SETTINGS, { scope: 'team', teamId: designId, value: null })
    assert.equal(cleared.status, 200)
    assert.deepEqual(cleared.body.data.own, { locked: false, value: null })
    assert.equal(cleared.body.data.resolved.setAtScope, 'organization')
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(organizationLadder))
  })
})

dbTest('switched off, the picker is unrestricted but the ladder still resolves; an unseen agent is not disclosed', async () => {
  await withApp(async (call) => {
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(null))
    const off = { enabled: false, tiers: [tier(1, OPENAI, 'gpt-5-nano')] }
    await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: off })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, {
      enabled: false,
      ladder: [{ ...tier(1, OPENAI, 'gpt-5-nano'), estimate: null }],
      referenceCredits: null,
      tiers: [],
    })

    for (const agentId of [hiddenAgentId, id('00000099')]) {
      const refused = await call(member, 'GET', `${EFFECTIVE}?agentId=${agentId}`)
      assert.equal(refused.status, 404)
      assert.equal(refused.body.error.code, 'AGENT_NOT_FOUND')
    }
  })
})

dbTest('an organisation lock refuses a team’s own ladder with 409', async () => {
  await withApp(async (call) => {
    const locked = await call(owner, 'PUT', SETTINGS, {
      locked: true, scope: 'organization', value: ladder(tier(1, OPENAI, 'gpt-5-nano')),
    })
    assert.equal(locked.status, 200)
    assert.equal(locked.body.data.own.locked, true)

    const view = await call(admin, 'GET', teamSettings(salesId))
    assert.equal(view.body.data.resolved.lockedAtScope, 'organization')

    // Refused as locked before its ladder is judged, however wrong the ladder is.
    for (const value of [ladder(tier(2, OPENAI, 'gpt-5-mini')), ladder(), null]) {
      const refused = await call(admin, 'PUT', SETTINGS, { scope: 'team', teamId: salesId, value })
      assert.equal(refused.status, 409)
      assert.equal(refused.body.error.code, 'SETTING_LOCKED_ABOVE')
    }
  })
})

dbTest('each ladder refusal carries its own code and the level it is on', async () => {
  await withApp(async (call) => {
    const refusal = async (actor: AuthorizedActionContext, body: unknown) => {
      const response = await call(actor, 'PUT', SETTINGS, body)
      assert.equal(response.status, 400)
      return { code: response.body.error.code, level: response.body.error.details?.level }
    }
    const organization = (value: unknown) => ({ scope: 'organization', value })

    assert.deepEqual(await refusal(owner, organization(ladder(
      tier(2, OPENAI, 'gpt-5-nano'), tier(2, OPENAI, 'gpt-5-mini'),
    ))), { code: 'MODEL_TIERS_DUPLICATE_LEVEL', level: 2 })
    assert.deepEqual(await refusal(owner, organization(ladder(
      tier(1, OPENAI, 'gpt-5-nano'), tier(4, OPENAI, 'gpt-5-nano'),
    ))), { code: 'MODEL_TIERS_DUPLICATE_MODEL', level: 4 })
    assert.deepEqual(await refusal(owner, organization(ladder())), {
      code: 'MODEL_TIERS_EMPTY', level: undefined,
    })
    // Switched off for the organisation, and not in Ledger at all.
    assert.deepEqual(await refusal(owner, organization(ladder(tier(3, ANTHROPIC, 'claude-haiku')))), {
      code: 'MODEL_TIER_MODEL_UNAVAILABLE', level: 3,
    })
    assert.deepEqual(await refusal(owner, organization(ladder(tier(5, OPENAI, 'gpt-9')))), {
      code: 'MODEL_TIER_MODEL_UNAVAILABLE', level: 5,
    })
    // Allowed for the organisation, switched off for Design only.
    assert.deepEqual(await refusal(admin, {
      scope: 'team', teamId: designId, value: ladder(tier(4, ANTHROPIC, 'claude-sonnet')),
    }), { code: 'MODEL_TIER_MODEL_UNAVAILABLE', level: 4 })
    assert.equal((await call(admin, 'PUT', SETTINGS, {
      scope: 'team', teamId: salesId, value: ladder(tier(4, ANTHROPIC, 'claude-sonnet')),
    })).status, 200)
  })
})

dbTest('an unchanged level passes after its model is switched off, and moving it does not', async () => {
  await withApp(async (call, { prisma }) => {
    const sonnet = tier(4, ANTHROPIC, 'claude-sonnet')
    assert.equal((await call(admin, 'PUT', SETTINGS, {
      scope: 'team', teamId: salesId, value: ladder(sonnet),
    })).status, 200)
    await disableForTeam(prisma, salesId, ANTHROPIC, 'claude-sonnet')

    const view = await call(admin, 'GET', teamSettings(salesId))
    assert.equal(pairs(view.body.data.choices).includes('anthropic/claude-sonnet'), false)
    assert.deepEqual(view.body.data.own.value, ladder(sonnet))

    const renamed = await call(admin, 'PUT', SETTINGS, {
      scope: 'team',
      teamId: salesId,
      value: ladder(tier(1, OPENAI, 'gpt-5-nano'), { ...sonnet, label: 'Deep thinking' }),
    })
    assert.equal(renamed.status, 200)

    const moved = await call(admin, 'PUT', SETTINGS, {
      scope: 'team', teamId: salesId, value: ladder({ ...sonnet, level: 5 }),
    })
    assert.equal(moved.status, 400)
    assert.equal(moved.body.error.code, 'MODEL_TIER_MODEL_UNAVAILABLE')
  })
})

dbTest('an unreadable catalogue is said on a read and refuses a ladder it cannot check', async () => {
  await withApp(async (call, { setLedgerDown }) => {
    await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: ladder(tier(1, OPENAI, 'gpt-5-nano')) })
    setLedgerDown(true)

    const view = await call(owner, 'GET', orgSettings)
    assert.equal(view.status, 200)
    assert.equal(view.body.data.choices, null)
    assert.equal(view.body.data.catalogueError?.code, 'LEDGER_MODEL_CATALOG_REQUEST_FAILED')
    assert.deepEqual(view.body.data.own.value, ladder(tier(1, OPENAI, 'gpt-5-nano')))

    const refused = await call(owner, 'PUT', SETTINGS, {
      scope: 'organization', value: ladder(tier(1, OPENAI, 'gpt-5-mini')),
    })
    assert.equal(refused.status, 503)
    assert.equal(refused.body.error.code, 'LEDGER_MODEL_CATALOG_REQUEST_FAILED')

    // Clearing checks nothing against the catalogue, so it still lands.
    const cleared = await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: null })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body.data.own.value, null)
    assert.equal(cleared.body.data.choices, null)
  })
})

dbTest('a write is audited as policy, without model names', async () => {
  await withApp(async (call, { prisma }) => {
    await call(admin, 'PUT', SETTINGS, {
      scope: 'team', teamId: salesId, value: ladder(tier(1, OPENAI, 'gpt-5-nano'), tier(2, OPENAI, 'gpt-5-mini')),
    })
    const entries = await prisma.auditLog.findMany({
      select: { action: true, metadata: true, resourceType: true },
      where: { action: 'inference.model_tiers.updated', organizationId: orgId },
    })
    assert.deepEqual(entries, [{
      action: 'inference.model_tiers.updated',
      metadata: { enabled: true, locked: false, scope: 'team', teamId: salesId, tierCount: 2 },
      resourceType: 'model_tiers',
    }])
  })
})

dbTest('the generic settings route refuses to write the key, and still reads it', async () => {
  await withApp(async (call) => {
    const refused = await call(owner, 'PUT', '/api/settings/scoped/inference.modelTiers', {
      locked: false, scope: 'organization', value: ladder(tier(1, ANTHROPIC, 'claude-haiku')),
    })
    assert.equal(refused.status, 400)
    assert.equal(refused.body.error.code, 'SETTING_KEY_RESERVED')

    await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: ladder(tier(1, OPENAI, 'gpt-5-nano')) })
    const read = await call(owner, 'GET', '/api/settings/scoped?keys=inference.modelTiers&scope=organization')
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.data.settings[0]?.value, ladder(tier(1, OPENAI, 'gpt-5-nano')))
  })
})

// ─── The installation's defaults ─────────────────────────────────────────────

dbTest('the installation’s defaults are the instance operator’s: an owner, an admin and a member are refused', async () => {
  await withApp(async (call) => {
    for (const actor of [owner, admin, member]) {
      assert.equal((await call(actor, 'GET', INSTALLATION)).status, 403)
      assert.equal((await call(actor, 'PUT', INSTALLATION, { value: null })).status, 403)
    }

    const read = await call(operator, 'GET', INSTALLATION)
    assert.equal(read.status, 200)
    assert.deepEqual({ ...read.body.data, choices: null }, {
      catalogueError: null, choices: null, locked: false, preview: [], value: null,
    })
    // Every live pair: no organisation's switched-off pair is filtered out here.
    assert.deepEqual(pairs(read.body.data.choices), [
      'anthropic/claude-haiku', 'anthropic/claude-sonnet', 'ledger-openai/gpt-5-mini', 'ledger-openai/gpt-5-nano',
    ])
  })
})

dbTest('a fresh organisation and its teams use the installation’s ladder until they set their own', async () => {
  await withApp(async (call) => {
    const defaults = installationLadder([tier(3, OPENAI, 'gpt-5-mini'), tier(1, OPENAI, 'gpt-5-nano', 'Quick')], false)
    const saved = await call(operator, 'PUT', INSTALLATION, { value: defaults })
    assert.equal(saved.status, 200)
    // Stored in level order.
    assert.deepEqual(saved.body.data.value?.tiers.map((entry) => entry.level), [1, 3])
    const projected = { enabled: false, tiers: [tier(1, OPENAI, 'gpt-5-nano', 'Quick'), tier(3, OPENAI, 'gpt-5-mini')] }

    // Installation alone: the organisation, a team and the picker all read it.
    const organization = await call(owner, 'GET', orgSettings)
    assert.deepEqual(organization.body.data.own, { locked: false, value: null })
    assert.deepEqual(organization.body.data.resolved, { lockedAtScope: null, setAtScope: 'installation', value: projected })
    assert.deepEqual(organization.body.data.above, { setAtScope: 'installation', value: projected })
    const team = await call(admin, 'GET', teamSettings(designId))
    assert.deepEqual(team.body.data.above, { setAtScope: 'installation', value: projected })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(projected))

    // Installation and organisation: the organisation's wins; the installation is what it would use.
    const own = ladder(tier(2, OPENAI, 'gpt-5-nano'))
    assert.equal((await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: own })).status, 200)
    const overridden = await call(owner, 'GET', orgSettings)
    assert.equal(overridden.body.data.resolved.setAtScope, 'organization')
    assert.deepEqual(overridden.body.data.above, { setAtScope: 'installation', value: projected })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(own))

    // All three: the team's wins; it would otherwise use the organisation's.
    const teamOwn = ladder(tier(4, OPENAI, 'gpt-5-mini'))
    assert.equal((await call(admin, 'PUT', SETTINGS, { scope: 'team', teamId: designId, value: teamOwn })).status, 200)
    assert.deepEqual((await call(admin, 'GET', teamSettings(designId))).body.data.above,
      { setAtScope: 'organization', value: own })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(teamOwn))

    // The organisation clears its own (`value: null`): back to the installation's for Sales.
    const cleared = await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: null })
    assert.equal(cleared.status, 200)
    assert.deepEqual(cleared.body.data.own, { locked: false, value: null })
    assert.equal(cleared.body.data.resolved.setAtScope, 'installation')
    assert.deepEqual((await call(member, 'GET', `${EFFECTIVE}?agentId=${salesAgentId}`)).body.data,
      effectiveOf(projected))
  })
})

dbTest('an organisation may lock with no value, pinning the installation’s ladder for its teams', async () => {
  await withApp(async (call) => {
    const defaults = installationLadder([tier(1, OPENAI, 'gpt-5-nano')])
    await call(operator, 'PUT', INSTALLATION, { value: defaults })
    const locked = await call(owner, 'PUT', SETTINGS, { locked: true, scope: 'organization', value: null })
    assert.equal(locked.status, 200)
    assert.deepEqual(locked.body.data.own, { locked: true, value: null })

    const team = await call(admin, 'GET', teamSettings(salesId))
    assert.deepEqual(team.body.data.resolved, {
      lockedAtScope: 'organization', setAtScope: 'installation', value: ladder(tier(1, OPENAI, 'gpt-5-nano')),
    })
    const refused = await call(admin, 'PUT', SETTINGS, {
      scope: 'team', teamId: salesId, value: ladder(tier(1, OPENAI, 'gpt-5-mini')),
    })
    assert.equal(refused.status, 409)
    assert.equal(refused.body.error.code, 'SETTING_LOCKED_ABOVE')
  })
})

dbTest('an installation lock refuses an organisation’s or a team’s ladder; clearing passes and a lower row waits', async () => {
  await withApp(async (call) => {
    const teamOwn = ladder(tier(2, OPENAI, 'gpt-5-mini'))
    assert.equal((await call(admin, 'PUT', SETTINGS, { scope: 'team', teamId: designId, value: teamOwn })).status, 200)
    const defaults = installationLadder([tier(1, OPENAI, 'gpt-5-nano')])
    const locked = await call(operator, 'PUT', INSTALLATION, { locked: true, value: defaults })
    assert.equal(locked.status, 200)
    assert.equal(locked.body.data.locked, true)

    const projected = ladder(tier(1, OPENAI, 'gpt-5-nano'))
    for (const url of [orgSettings, teamSettings(designId)]) {
      assert.deepEqual((await call(owner, 'GET', url)).body.data.resolved, {
        lockedAtScope: 'installation', setAtScope: 'installation', value: projected,
      })
    }
    // The team's row is still there, and ignored.
    assert.deepEqual((await call(owner, 'GET', teamSettings(designId))).body.data.own, { locked: false, value: teamOwn })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(projected))

    for (const body of [
      { scope: 'organization', value: ladder(tier(1, OPENAI, 'gpt-5-mini')) },
      { scope: 'team', teamId: designId, value: ladder(tier(1, OPENAI, 'gpt-5-mini')) },
      // Refused as locked before the ladder is judged.
      { scope: 'organization', value: ladder() },
    ]) {
      const refused = await call(owner, 'PUT', SETTINGS, body)
      assert.equal(refused.status, 409)
      assert.equal(refused.body.error.code, 'SETTING_LOCKED_ABOVE')
    }
    assert.equal((await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: null })).status, 200)
    assert.equal((await call(admin, 'PUT', SETTINGS, { scope: 'team', teamId: salesId, value: null })).status, 200)

    // Unlocked, the row that waited answers again.
    await call(operator, 'PUT', INSTALLATION, { locked: false, value: defaults })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(teamOwn))
  })
})

dbTest('organisation rows stay their organisation’s; another organisation reads the installation’s', async () => {
  await withApp(async (call) => {
    const defaults = installationLadder([tier(1, OPENAI, 'gpt-5-nano')])
    await call(operator, 'PUT', INSTALLATION, { value: defaults })
    const own = ladder(tier(1, ANTHROPIC, 'claude-sonnet'))
    assert.equal((await call(owner, 'PUT', SETTINGS, { locked: true, scope: 'organization', value: own })).status, 200)

    const other = await call(otherAdmin, 'GET', orgSettings)
    assert.deepEqual(other.body.data.own, { locked: false, value: null })
    assert.deepEqual(other.body.data.resolved, {
      lockedAtScope: null, setAtScope: 'installation', value: ladder(tier(1, OPENAI, 'gpt-5-nano')),
    })
    assert.deepEqual((await call(otherAdmin, 'GET', EFFECTIVE)).body.data,
      effectiveOf(ladder(tier(1, OPENAI, 'gpt-5-nano'))))
    // The first organisation's lock binds its own teams only.
    const otherTeam = ladder(tier(2, OPENAI, 'gpt-5-mini'))
    assert.equal((await call(otherAdmin, 'PUT', SETTINGS, {
      scope: 'team', teamId: otherTeamId, value: otherTeam,
    })).status, 200)
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(own))
  })
})

dbTest('each installation refusal carries its code; any live pair is allowed, and an unchanged level passes', async () => {
  await withApp(async (call, { setCatalogue }) => {
    const refusal = async (value: unknown) => {
      const response = await call(operator, 'PUT', INSTALLATION, { value })
      assert.equal(response.status, 400)
      return { code: response.body.error.code, level: response.body.error.details?.level }
    }
    assert.deepEqual(await refusal(installationLadder([tier(2, OPENAI, 'gpt-5-nano'), tier(2, OPENAI, 'gpt-5-mini')])),
      { code: 'MODEL_TIERS_DUPLICATE_LEVEL', level: 2 })
    assert.deepEqual(await refusal(installationLadder([tier(1, OPENAI, 'gpt-5-nano'), tier(4, OPENAI, 'gpt-5-nano')])),
      { code: 'MODEL_TIERS_DUPLICATE_MODEL', level: 4 })
    assert.deepEqual(await refusal(installationLadder([])), { code: 'MODEL_TIERS_EMPTY', level: undefined })
    assert.deepEqual(await refusal(installationLadder([tier(5, OPENAI, 'gpt-9')])),
      { code: 'MODEL_TIER_MODEL_UNAVAILABLE', level: 5 })
    // The body itself is bounded: a reference amount below the floor never reaches the ladder checks.
    const outOfRange = await call(operator, 'PUT', INSTALLATION, {
      value: { ...installationLadder([tier(1, OPENAI, 'gpt-5-nano')]), referenceCredits: 10 },
    })
    assert.equal(outOfRange.status, 400)
    assert.equal(outOfRange.body.error.code, 'VALIDATION_ERROR')

    // Switched off by one organisation is no reason to refuse it here.
    const haiku = tier(3, ANTHROPIC, 'claude-haiku')
    assert.equal((await call(operator, 'PUT', INSTALLATION, { value: installationLadder([haiku]) })).status, 200)

    // Ledger withdraws it: the level stays, a rename passes, a move does not.
    setCatalogue(catalogue.filter((entry) => entry.id !== 'claude-haiku'))
    const view = await call(operator, 'GET', INSTALLATION)
    assert.equal(pairs(view.body.data.choices).includes('anthropic/claude-haiku'), false)
    assert.equal((await call(operator, 'PUT', INSTALLATION, {
      value: installationLadder([{ ...haiku, label: 'Careful' }, tier(1, OPENAI, 'gpt-5-nano')]),
    })).status, 200)
    assert.deepEqual(await refusal(installationLadder([{ ...haiku, level: 4 }])),
      { code: 'MODEL_TIER_MODEL_UNAVAILABLE', level: 4 })
  })
})

dbTest('an unreadable catalogue: the installation read still answers, a ladder is refused 503, removing lands', async () => {
  await withApp(async (call, { setLedgerDown }) => {
    const defaults = installationLadder([tier(1, OPENAI, 'gpt-5-nano')])
    await call(operator, 'PUT', INSTALLATION, { value: defaults })
    setLedgerDown(true)

    const view = await call(operator, 'GET', INSTALLATION)
    assert.equal(view.status, 200)
    assert.equal(view.body.data.choices, null)
    assert.equal(view.body.data.catalogueError?.code, 'LEDGER_MODEL_CATALOG_REQUEST_FAILED')
    assert.deepEqual(view.body.data.value, defaults)

    const refused = await call(operator, 'PUT', INSTALLATION, { value: installationLadder([tier(1, OPENAI, 'gpt-5-mini')]) })
    assert.equal(refused.status, 503)
    assert.equal(refused.body.error.code, 'LEDGER_MODEL_CATALOG_REQUEST_FAILED')

    // A setup with no levels checks nothing against the catalogue either.
    const bare = await call(operator, 'PUT', INSTALLATION, { value: converted([]) })
    assert.equal(bare.status, 200)
    assert.deepEqual(bare.body.data.preview, [])

    const removed = await call(operator, 'PUT', INSTALLATION, { value: null })
    assert.equal(removed.status, 200)
    assert.deepEqual({ ...removed.body.data, catalogueError: null }, {
      catalogueError: null, choices: null, locked: false, preview: [], value: null,
    })
  })
})

dbTest('an installation write is audited as policy, without model names or figures', async () => {
  await withApp(async (call, { prisma }) => {
    await call(operator, 'PUT', INSTALLATION, {
      locked: true,
      value: converted([tier(1, OPENAI, 'gpt-5-nano'), tier(2, OPENAI, 'gpt-5-mini')], true),
    })
    await call(operator, 'PUT', INSTALLATION, { value: null })
    const entries = await prisma.auditLog.findMany({
      select: { action: true, actorId: true, metadata: true, resourceId: true, resourceType: true },
      where: { action: 'inference.model_tiers.installation_updated', organizationId: orgId },
    })
    const entry = (metadata: Record<string, unknown>) => ({
      action: 'inference.model_tiers.installation_updated',
      actorId: operatorId,
      metadata,
      resourceId: 'installation',
      resourceType: 'model_tiers',
    })
    // Two writes may share a millisecond (`timestamp(3)`), so their order is
    // asserted on what they say, not when.
    const tierCount = (row: { metadata: unknown }) => (row.metadata as { tierCount: number }).tierCount
    assert.deepEqual([...entries].sort((a, b) => tierCount(b) - tierCount(a)), [
      entry({ conversionSet: true, enabled: true, locked: true, tierCount: 2 }),
      entry({ conversionSet: false, enabled: false, locked: false, tierCount: 0 }),
    ])
  })
})

// ─── What credits buy, at today's prices ─────────────────────────────────────

/** The estimate a level carries in an effective answer, by model. */
const estimatesOf = (data: EffectiveModelTiers) =>
  Object.fromEntries(data.ladder.map((entry) => [entry.model, entry.estimate]))

/**
 * Nothing a person who is not the operator reads may carry a price, a rate or
 * a token count — only the two integers and the reference amount.
 */
const assertNoPricing = (body: unknown) => {
  const text = JSON.stringify(body)
  for (const leak of ['creditsPerUsd', '1300', 'pricing', 'price', 'Million', 'tokens', '0.05', '0.25']) {
    assert.equal(text.includes(leak), false, `${leak} reached a non-operator answer`)
  }
}

dbTest('an organisation’s and a team’s own levels are estimated from the installation’s two numbers', async () => {
  await withApp(async (call) => {
    // The installation sets no levels, only the numbers: it is no ladder, but it prices every other one.
    const bare = await call(operator, 'PUT', INSTALLATION, { value: converted([]) })
    assert.equal(bare.status, 200)
    assert.deepEqual((await call(owner, 'GET', orgSettings)).body.data.above, { setAtScope: null, value: null })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(null))

    // An organisation's own levels: a priced model, and one Ledger publishes no price for.
    const own = ladder(tier(1, OPENAI, 'gpt-5-nano'), tier(3, ANTHROPIC, 'claude-sonnet'))
    assert.equal((await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: own })).status, 200)
    const sales = await call(member, 'GET', `${EFFECTIVE}?agentId=${salesAgentId}`)
    assert.deepEqual(estimatesOf(sales.body.data), {
      'claude-sonnet': null,
      'gpt-5-nano': { replies: 12_000, tasks: 540 },
    })
    assert.equal(sales.body.data.referenceCredits, 10_000)
    assertNoPricing(sales.body)

    // A team's own level, on a model no other scope named.
    const teamOwn = ladder(tier(2, OPENAI, 'gpt-5-mini', 'Everyday'))
    assert.equal((await call(admin, 'PUT', SETTINGS, { scope: 'team', teamId: designId, value: teamOwn })).status, 200)
    const design = await call(member, 'GET', EFFECTIVE)
    assert.deepEqual(design.body.data.ladder, [
      { ...tier(2, OPENAI, 'gpt-5-mini', 'Everyday'), estimate: { replies: 2_400, tasks: 100 } },
    ])
    assertNoPricing(design.body)
    // The settings answers project the installation: neither number is in them.
    assertNoPricing((await call(owner, 'GET', orgSettings)).body)
    assertNoPricing((await call(admin, 'GET', teamSettings(designId))).body)
  })
})

dbTest('without an installation value or a conversion, no level has an estimate and no reference amount', async () => {
  await withApp(async (call) => {
    const own = ladder(tier(1, OPENAI, 'gpt-5-nano'))
    await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: own })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(own))

    // An installation that does not charge credits: its levels, and no estimate anywhere.
    await call(operator, 'PUT', INSTALLATION, { value: installationLadder([tier(2, OPENAI, 'gpt-5-mini')]) })
    assert.deepEqual((await call(member, 'GET', EFFECTIVE)).body.data, effectiveOf(own))
    const preview = (await call(operator, 'GET', INSTALLATION)).body.data.preview
    assert.deepEqual(preview, [{ ...tier(2, OPENAI, 'gpt-5-mini'), estimate: null }])
  })
})

dbTest('a price list that cannot be read leaves the estimates out; the levels are still answered', async () => {
  await withApp(async (call, { prisma, setLedgerDown }) => {
    // Written straight to the row, so no price read has happened in this server yet.
    await prisma.installationSetting.create({
      data: {
        key: MODEL_TIERS_SETTING_KEY,
        updatedByUserId: operatorId,
        value: converted([tier(1, OPENAI, 'gpt-5-nano')], true),
      },
    })
    setLedgerDown(true)

    const effective = await call(member, 'GET', EFFECTIVE)
    assert.equal(effective.status, 200)
    assert.deepEqual(effective.body.data, effectiveOf(ladder(tier(1, OPENAI, 'gpt-5-nano'))))

    const view = await call(operator, 'GET', INSTALLATION)
    assert.equal(view.status, 200)
    assert.equal(view.body.data.choices, null)
    assert.deepEqual(view.body.data.preview, [{ ...tier(1, OPENAI, 'gpt-5-nano'), estimate: null }])
  })
})

dbTest('the installation answers its saved levels as people are shown them, recomputed on save', async () => {
  await withApp(async (call) => {
    const saved = await call(operator, 'PUT', INSTALLATION, {
      value: converted([tier(4, ANTHROPIC, 'claude-haiku'), tier(1, OPENAI, 'gpt-5-nano', 'Quick')]),
    })
    assert.equal(saved.status, 200)
    const preview = [
      { ...tier(1, OPENAI, 'gpt-5-nano', 'Quick'), estimate: { replies: 12_000, tasks: 540 } },
      { ...tier(4, ANTHROPIC, 'claude-haiku'), estimate: { replies: 46, tasks: 2 } },
    ]
    assert.deepEqual(saved.body.data.preview, preview)
    assert.deepEqual((await call(operator, 'GET', INSTALLATION)).body.data.preview, preview)
    // Stored as sent, less nothing it computed: no estimate and no price on the value.
    assert.deepEqual(saved.body.data.value, converted([tier(1, OPENAI, 'gpt-5-nano', 'Quick'), tier(4, ANTHROPIC, 'claude-haiku')]))

    // And a fresh organisation is shown exactly that.
    const effective = await call(member, 'GET', EFFECTIVE)
    assert.deepEqual(effective.body.data.ladder, preview)
    assert.equal(effective.body.data.referenceCredits, 10_000)
    assertNoPricing(effective.body)

    // A different reference amount is a different preview, at once.
    const resaved = await call(operator, 'PUT', INSTALLATION, {
      value: { ...converted([tier(1, OPENAI, 'gpt-5-nano')]), referenceCredits: 1000 },
    })
    assert.deepEqual(resaved.body.data.preview, [{ ...tier(1, OPENAI, 'gpt-5-nano'), estimate: { replies: 1_200, tasks: 54 } }])
  })
})
