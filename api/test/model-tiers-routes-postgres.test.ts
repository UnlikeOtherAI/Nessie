import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify, { type FastifyReply } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  isAdminActor,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
  type EffectiveModelTiers,
  type ModelTiersSettings,
} from '@nessie/schemas'

import { registerModelTierRoutes } from '../src/sections/inference/routes/model-tiers.js'
import { registerScopedSettingsRoutes } from '../src/sections/workflows/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Simple model choices against a real database: the cascade (a team inherits,
 * overrides, clears, and is refused under an organisation lock) is
 * `ScopedSetting` rows and advisory locks, and the choices a level may map to
 * are the live catalogue less the `inference_models` / team availability rows
 * — none of which a fake client can show. Ledger is stubbed at `fetch`, as the
 * catalogue route tests stub it.
 */

const suite = 'c7e1'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const projectId = id('00000002')
const designId = id('00000003')
const salesId = id('00000004')
const foreignTeamId = id('00000005')
const ownerId = id('00000010')
const adminId = id('00000011')
const memberId = id('00000012')
const userIds = [ownerId, adminId, memberId]
const salesAgentId = id('00000020')
const hiddenAgentId = id('00000021')

const OPENAI = 'ledger-openai'
const ANTHROPIC = 'anthropic'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const catalogue = [
  { id: 'gpt-5-nano', service: { id: OPENAI, name: 'OpenAI' } },
  { id: 'gpt-5-mini', service: { id: OPENAI, name: 'OpenAI' } },
  // Switched off for the whole organisation.
  { id: 'claude-haiku', service: { id: ANTHROPIC, name: 'Anthropic' } },
  // Switched off for Design only.
  { id: 'claude-sonnet', service: { id: ANTHROPIC, name: 'Anthropic' } },
].map((entry) => ({ ...entry, endpoints: ['chat/completions'], kind: 'service' }))

const actorFor = (userId: string, role: string): AuthorizedActionContext => ({
  actionContext: { requestId: `req-tiers-${userId}`, teamId: parseTeamId(designId) },
  actor: { actorId: userId, actorType: 'user', roles: [role] },
  tenant: {
    organizationId: parseOrganizationId(orgId),
    projectId: parseProjectId(projectId),
    teamId: parseTeamId(designId),
  },
} as AuthorizedActionContext)

const owner = actorFor(ownerId, 'owner')
const admin = actorFor(adminId, 'admin')
const member = actorFor(memberId, 'member')

const cleanup = async (prisma: PrismaClient) => {
  await prisma.auditLog.deleteMany({ where: { organizationId: orgId } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId: orgId } })
  await prisma.agent.deleteMany({ where: { organizationId: orgId } })
  await prisma.teamInferenceModelAvailability.deleteMany({ where: { teamId: { in: [designId, salesId] } } })
  await prisma.inferenceProvider.deleteMany({ where: { organizationId: orgId } })
  await prisma.team.deleteMany({ where: { id: { in: [designId, salesId] } } })
  await prisma.project.deleteMany({ where: { id: projectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `org-tiers-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((userId, index) => ({
      displayName: `Tiers ${index}`,
      email: `tiers-${suite}-${index}@test.local`,
      id: userId,
    })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, role: 'owner', userId: ownerId },
      { organizationId: orgId, role: 'admin', userId: adminId },
      { organizationId: orgId, role: 'member', userId: memberId },
    ],
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.createMany({
    data: [
      { id: designId, name: `Design ${suite}`, projectId },
      { id: salesId, name: `Sales ${suite}`, projectId },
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
  prisma.teamInferenceModelAvailability.create({
    data: { createdByActorId: adminId, enabled: false, model, provider, teamId, updatedByActorId: adminId },
  })

/** Whichever of the three answers a call returns, loose enough to assert on. */
type Body = {
  data: ModelTiersSettings & EffectiveModelTiers & { settings: Array<{ value: unknown }> }
  error: { code: string; details?: { level?: number } }
}

type Call = (
  actor: AuthorizedActionContext,
  method: 'GET' | 'PUT',
  url: string,
  payload?: unknown,
) => Promise<{ body: Body; status: number }>

const withApp = async (
  run: (call: Call, context: { prisma: PrismaClient; setLedgerDown: (down: boolean) => void }) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  const originalFetch = globalThis.fetch
  const originalLedgerPublicUrl = process.env.LEDGER_PUBLIC_URL
  let ledgerDown = false
  globalThis.fetch = (async () => ledgerDown
    ? new Response('unavailable', { status: 502 })
    : new Response(JSON.stringify({ data: catalogue }), {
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
    config: { model: { apiKey: 'lk_test', baseUrl: 'https://ledger.example/v1/openai' } },
    isAgentAccessibleToActor: async (_context: AuthorizedActionContext, agentId: string) =>
      agentId !== hiddenAgentId,
    ledgerIdentity: null,
    prisma,
    requireActorContext: () => actor,
    requireOrgAdmin: (context: AuthorizedActionContext, reply: FastifyReply) =>
      isAdminActor(context) || refuse(reply, 'Owner or admin access required'),
    requireOwner: (context: AuthorizedActionContext, reply: FastifyReply) =>
      context.actor.roles?.includes('owner') || refuse(reply, 'Owner access required'),
    requireUserActor: (context: AuthorizedActionContext) => context.actor.actorType === 'user',
  } as unknown as RouteDeps
  try {
    await cleanup(prisma)
    await seed(prisma)
    await app.register(async (scoped) => {
      registerModelTierRoutes(scoped, deps)
    }, { prefix: '/api/v1/inference' })
    await app.register(async (scoped) => {
      registerScopedSettingsRoutes(scoped, deps)
    }, { prefix: '/api/v1/workflows' })
    await run(async (as, method, url, payload) => {
      actor = as
      const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) })
      return { body: response.json<Body>(), status: response.statusCode }
    }, { prisma, setLedgerDown: (down) => { ledgerDown = down } })
  } finally {
    await app.close()
    globalThis.fetch = originalFetch
    if (originalLedgerPublicUrl === undefined) delete process.env.LEDGER_PUBLIC_URL
    else process.env.LEDGER_PUBLIC_URL = originalLedgerPublicUrl
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

const SETTINGS = '/api/v1/inference/model-tiers/settings'
const orgSettings = `${SETTINGS}?scope=organization`
const teamSettings = (teamId: string) => `${SETTINGS}?scope=team&teamId=${teamId}`
const tier = (level: number, provider: string, model: string, label: string | null = null) =>
  ({ label, level, model, provider })
const ladder = (...tiers: ReturnType<typeof tier>[]) => ({ enabled: true, tiers })
const pairs = (choices: Array<{ model: string; provider: string }> | null) =>
  (choices ?? []).map((choice) => `${choice.provider}/${choice.model}`).sort()

dbTest('the organisation is its owner’s and a team is its owners’ and admins’, as the catalogues are', async () => {
  await withApp(async (call) => {
    assert.equal((await call(owner, 'GET', orgSettings)).status, 200)
    assert.equal((await call(admin, 'GET', orgSettings)).status, 403)
    assert.equal((await call(member, 'GET', orgSettings)).status, 403)
    assert.equal((await call(admin, 'PUT', SETTINGS, { scope: 'organization', value: null })).status, 403)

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
    assert.equal((await call(admin, 'GET', `${SETTINGS}?scope=team`)).status, 400)
  })
})

dbTest('the choices are the live pairs the scope may use', async () => {
  await withApp(async (call) => {
    const organization = await call(owner, 'GET', orgSettings)
    assert.deepEqual(organization.body.data, {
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

    const inherited = await call(admin, 'GET', teamSettings(designId))
    assert.deepEqual(inherited.body.data.own, { locked: false, value: null })
    assert.deepEqual(inherited.body.data.resolved, {
      lockedAtScope: null, setAtScope: 'organization', value: organizationLadder,
    })
    assert.deepEqual((await call(member, 'GET', '/api/v1/inference/model-tiers')).body.data, organizationLadder)

    const teamLadder = ladder(tier(2, OPENAI, 'gpt-5-mini', 'Everyday'))
    const override = await call(admin, 'PUT', SETTINGS, {
      // `locked` means nothing at a team: there is no personal level below it.
      locked: true, scope: 'team', teamId: designId, value: teamLadder,
    })
    assert.equal(override.status, 200)
    assert.deepEqual(override.body.data.own, { locked: false, value: teamLadder })
    assert.equal(override.body.data.resolved.setAtScope, 'team')

    // The member's session team is Design; an agent in Sales answers for Sales.
    assert.deepEqual((await call(member, 'GET', '/api/v1/inference/model-tiers')).body.data, teamLadder)
    assert.deepEqual(
      (await call(member, 'GET', `/api/v1/inference/model-tiers?agentId=${salesAgentId}`)).body.data,
      organizationLadder,
    )

    const cleared = await call(admin, 'PUT', SETTINGS, { scope: 'team', teamId: designId, value: null })
    assert.equal(cleared.status, 200)
    assert.deepEqual(cleared.body.data.own, { locked: false, value: null })
    assert.equal(cleared.body.data.resolved.setAtScope, 'organization')
    assert.deepEqual((await call(member, 'GET', '/api/v1/inference/model-tiers')).body.data, organizationLadder)
  })
})

dbTest('switched off, the effective ladder is empty, and an agent the caller may not see is not disclosed', async () => {
  await withApp(async (call) => {
    assert.deepEqual((await call(member, 'GET', '/api/v1/inference/model-tiers')).body.data, {
      enabled: false, tiers: [],
    })
    await call(owner, 'PUT', SETTINGS, {
      scope: 'organization', value: { enabled: false, tiers: [tier(1, OPENAI, 'gpt-5-nano')] },
    })
    assert.deepEqual((await call(member, 'GET', '/api/v1/inference/model-tiers')).body.data, {
      enabled: false, tiers: [],
    })

    for (const agentId of [hiddenAgentId, id('00000099')]) {
      const refused = await call(member, 'GET', `/api/v1/inference/model-tiers?agentId=${agentId}`)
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
    const refused = await call(owner, 'PUT', '/api/v1/workflows/settings/scoped/inference.modelTiers', {
      locked: false, scope: 'organization', value: ladder(tier(1, ANTHROPIC, 'claude-haiku')),
    })
    assert.equal(refused.status, 400)
    assert.equal(refused.body.error.code, 'SETTING_KEY_RESERVED')

    await call(owner, 'PUT', SETTINGS, { scope: 'organization', value: ladder(tier(1, OPENAI, 'gpt-5-nano')) })
    const read = await call(owner, 'GET', '/api/v1/workflows/settings/scoped?keys=inference.modelTiers&scope=organization')
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.data.settings[0]?.value, ladder(tier(1, OPENAI, 'gpt-5-nano')))
  })
})
