import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { deepWaterBriefTools } from '@nessie/mcp-manage'
import {
  applyDeepWaterScopeResult,
  readDeepWaterBriefRun,
  settleDeepWaterPersonAction,
  type PinnedFetch,
  type ResolveLiveEntitlementsDeps,
  type UoaDelegatedIdentitySettings,
} from '@nessie/runtime'
import { LedgerScopeResultSchema, deepWaterBriefActionJobKey, type AuthorizedActionContext } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { registerResearchRunRoutes } from '../src/routes/integrations/research-runs.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A real team on the DeepWater brief contract for the brief API suites: its
 * switch on, its connector projecting the brief tools, a public room with a
 * thread, and three people — the requester (linked to DeepWater through UOA on
 * this team), a colleague in the same room, and an organisation owner. The app
 * is the brief API alone, with each request acting as whichever person the
 * suite names.
 *
 * This is a bound fixture: human identity is stable-principal attribution,
 * while the injected actor context supplies the already-admitted live roles.
 */

export const dbTest = process.env.DATABASE_URL ? test : test.skip

process.env.LEDGER_PROXY_TOKEN = 'nessie-ledger-app-api-key'

export type Person = 'requester' | 'colleague' | 'owner'

export type BriefApiFixture = {
  prisma: PrismaClient
  app: FastifyInstance
  ids: Record<'organization' | 'project' | 'team' | 'channel' | 'thread' | 'connector' | Person, string>
  identity: { subject: string; organizationId: string; teamId: string; tokenVersion: number }
  uoaEntitlementDeps: ResolveLiveEntitlementsDeps
  published: Array<{ event: string; data: unknown }>
  /** Every request acts as this person from now on. */
  actAs: (person: Person) => void
  /** Give a person a live UOA session identity (the requester has one from the start). */
  signIn: (person: Person, identity: BriefApiFixture['identity']) => void
  request: (method: 'GET' | 'POST', url: string, body?: unknown) => Promise<{
    statusCode: number
    body: { data?: Record<string, unknown>; error?: { code: string; details?: unknown } }
  }>
  briefJobs: (runId: string) => Promise<Array<{ payload: Record<string, unknown> }>>
}

export const RUNS = '/api/integrations/products/deep-water/research-runs'

const uoaKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
const uoaSettings: UoaDelegatedIdentitySettings = {
  authBaseUrl: 'https://uoa.example.test',
  clientSecret: 'deepwater-fixture-secret',
  configUrl: 'https://nessie.example.test/config',
  kid: 'deepwater-fixture',
  privateKeyPem: uoaKey.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  sourceDomain: 'nessie.example.test',
}

const uoaEntitlementDepsFor = (externalOrgId: string, externalTeamId: string) => ({
  settings: uoaSettings,
  resolveHost: async () => ['93.184.216.34'],
  fetchImpl: (async () => new Response(JSON.stringify({ org: {
    org_id: externalOrgId,
    org_role: 'member',
    teams: [externalTeamId],
    team_roles: { [externalTeamId]: 'member' },
  } }), { status: 200 })) as PinnedFetch,
})

const seed = async (): Promise<{ fixture: BriefApiFixture; cleanup: () => Promise<void> }> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `uoa-org-${suffix}`
  const externalTeamId = `uoa-team-${suffix}`
  const organization = await prisma.organization.create({ data: { name: null, externalOrgId } })
  const createUser = async () => {
    const id = randomUUID()
    const subject = `uoa|${id}`
    const user = await prisma.user.create({ data: { id, uoaSub: subject } })
    await prisma.organizationPrincipal.create({
      data: { organizationId: organization.id, userId: user.id, uoaSub: subject },
    })
    return user
  }
  const users = {
    requester: await createUser(),
    colleague: await createUser(),
    owner: await createUser(),
  }
  const anchor = await prisma.project.create({ data: { name: null, organizationId: organization.id } })
  const team = await prisma.team.create({
    data: {
      name: null,
      projectId: anchor.id,
      externalOrgId,
      externalTeamId,
    },
  })
  await prisma.project.update({ data: { teamId: team.id }, where: { id: anchor.id } })
  const project = await prisma.project.create({
    data: { name: 'Research', organizationId: organization.id, teamId: team.id },
  })
  const channel = await prisma.channel.create({
    data: {
      label: 'research', slug: `research-${suffix}`,
      organizationId: organization.id, projectId: project.id, teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const catalog = await prisma.mcpCatalogEntry.findFirstOrThrow({
    where: { name: 'deep-water', organizationId: null, visibility: 'public' },
    select: { id: true },
  })
  const connector = await prisma.mcpServerInstance.create({
    data: {
      catalogEntryId: catalog.id,
      credentialRef: 'LEDGER_PROXY_TOKEN',
      installedBy: users.owner.id,
      lifecycleState: 'active',
      organizationId: organization.id,
      scopeId: team.id,
      scopeType: 'team',
      discoveredTools: deepWaterBriefTools.map((tool) => ({ name: tool.name })),
    },
  })
  await prisma.productTeamEnablement.create({
    data: { organizationId: organization.id, teamId: team.id, productSlug: 'deep-water', enabled: true },
  })
  const identity = {
    subject: `uoa|${users.requester.id}`,
    organizationId: externalOrgId,
    teamId: externalTeamId,
    tokenVersion: 3,
  }
  const uoaEntitlementDeps = uoaEntitlementDepsFor(externalOrgId, externalTeamId)
  await Promise.all(Object.values(users).map((user) => prisma.productAccountLink.create({
    data: {
      organizationId: organization.id,
      userId: user.id,
      productSlug: 'nessie',
      uoaSub: `uoa|${user.id}`,
      uoaTokenVersion: 3,
      activeOrgId: externalOrgId,
      activeTeamId: externalTeamId,
      status: 'linked',
    },
  })))
  await prisma.productAccountLink.create({
    data: {
      organizationId: organization.id,
      userId: users.requester.id,
      productSlug: 'deep-water',
      uoaSub: identity.subject,
      uoaTokenVersion: identity.tokenVersion,
      status: 'linked',
    },
  })

  let actor: Person = 'requester'
  const identities: Partial<Record<Person, BriefApiFixture['identity']>> = {
    requester: identity,
    colleague: { ...identity, subject: `uoa|${users.colleague.id}` },
    owner: { ...identity, subject: `uoa|${users.owner.id}` },
  }
  const contextFor = (person: Person): AuthorizedActionContext => ({
    actionContext: {
      requestId: `request-${randomUUID()}`,
      teamId: team.id,
      ...(identities[person] ? { uoaIdentity: identities[person] } : {}),
    },
    actor: { actorId: users[person].id, actorType: 'user', roles: [person === 'owner' ? 'owner' : 'member'] },
    tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
  }) as unknown as AuthorizedActionContext
  const published: BriefApiFixture['published'] = []
  const app = Fastify({ logger: false })
  registerResearchRunRoutes(app, {
    prisma,
    realtimeHub: {
      publishWs: async (_scopes: unknown, input: { event: string; data: unknown }) => {
        published.push({ event: input.event, data: input.data })
      },
    },
    requireActorContext: () => contextFor(actor),
    requireUserActor: () => true,
    loadPersonalAssistantState: async () => null,
    ledgerIdentity: { requestHeaders: async () => ({}) },
    uoaEntitlementDeps,
  } as unknown as RouteDeps)
  await app.ready()

  const fixture: BriefApiFixture = {
    prisma,
    app,
    ids: {
      organization: organization.id, project: project.id, team: team.id, channel: channel.id,
      thread: thread.id, connector: connector.id,
      requester: users.requester.id, colleague: users.colleague.id, owner: users.owner.id,
    },
    identity,
    uoaEntitlementDeps,
    published,
    actAs: (person) => { actor = person },
    signIn: (person, next) => { identities[person] = next },
    request: async (method, url, body) => {
      const response = await app.inject({ method, url, ...(body === undefined ? {} : { payload: body as object }) })
      return { statusCode: response.statusCode, body: response.json() }
    },
    briefJobs: (runId) => prisma.$queryRawUnsafe(
      `SELECT payload FROM queue_jobs WHERE topic = 'deep_water.brief.action' AND payload->>'runId' = $1`,
      runId,
    ),
  }
  return {
    fixture,
    cleanup: async () => {
      await app.close()
      await prisma.$executeRawUnsafe(`DELETE FROM queue_jobs WHERE payload->>'organizationId' = $1`, organization.id)
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((user) => user.id) } } })
      await prisma.$disconnect()
    },
  }
}

export const withBriefApi = (name: string, body: (fixture: BriefApiFixture) => Promise<void>): void => {
  dbTest(name, async () => {
    const { fixture, cleanup } = await seed()
    try {
      await body(fixture)
    } finally {
      await cleanup()
    }
  })
}

/** A person opens a brief from the fixture's public thread. */
export const open = async (fixture: BriefApiFixture, body: Record<string, unknown> = {}) => {
  const actionId = randomUUID()
  const response = await fixture.request('POST', RUNS, {
    actionId,
    origin: { kind: 'thread', channelId: fixture.ids.channel, threadId: fixture.ids.thread },
    topic: 'Heat pumps in older houses',
    settings: { depth: 'light' },
    ...body,
  })
  return { actionId, response, runId: String(response.body.data?.id ?? '') }
}

/** Ledger opened the brief and its planner answered the first turn. */
export const drafted = async (fixture: BriefApiFixture, runId: string, pillars: string[] = ['Costs']) => {
  const result = LedgerScopeResultSchema.parse({
    id: `rs_${randomUUID().replaceAll('-', '')}`,
    status: 'drafting',
    error_code: null,
    title: null,
    turn: { id: randomUUID(), seq: 1, status: 'complete', author_kind: 'person', error_code: null, retryable: false },
    brief: {
      state: 'drafting', revision: 1, topic: 'Heat pumps in older houses', reply: 'Here is a start.',
      pillars,
      settings: {
        depth: 'light', chapter_depth: 'standard', search_quality: 'standard', languages: [],
        output_language: 'en', recency: 'any', writing_style: 'standard',
      },
      locked_settings: ['depth'], open_questions: [], analysis: null, ready: pillars.length > 0,
    },
  })
  await fixture.prisma.$transaction((tx) => applyDeepWaterScopeResult(tx, {
    organizationId: fixture.ids.organization,
    runId,
    result,
  }))
}

/**
 * The opening job gave up the way the worker does after its retry window:
 * the opening action ends as unavailable and the job finishes. DeepWater
 * never named the brief.
 */
export const openingGaveUp = async (fixture: BriefApiFixture, runId: string): Promise<void> => {
  const run = await readDeepWaterBriefRun(fixture.prisma, { organizationId: fixture.ids.organization, runId })
  const opening = run?.scopeState?.pendingAction?.actionId
  if (!opening) throw new Error(`brief ${runId} has no opening action`)
  await fixture.prisma.$transaction((tx) => settleDeepWaterPersonAction(tx, {
    organizationId: fixture.ids.organization, runId, actionId: opening, errorCode: 'unavailable',
  }))
  await fixture.prisma.$executeRawUnsafe(
    `UPDATE queue_jobs SET status = 'done' WHERE idempotency_key = $1`,
    deepWaterBriefActionJobKey(runId, opening),
  )
}

/** The organisation owner, linked to DeepWater and signed in on the team. */
export const signInOwner = async (fixture: BriefApiFixture): Promise<BriefApiFixture['identity']> => {
  const identity = {
    subject: `uoa|${fixture.ids.owner}`, organizationId: fixture.identity.organizationId,
    teamId: fixture.identity.teamId, tokenVersion: 5,
  }
  await fixture.prisma.productAccountLink.create({
    data: {
      organizationId: fixture.ids.organization, userId: fixture.ids.owner, productSlug: 'deep-water',
      uoaSub: identity.subject, uoaTokenVersion: 5, status: 'linked',
    },
  })
  await fixture.prisma.productAccountLink.update({
    where: {
      organizationId_userId_productSlug: {
        organizationId: fixture.ids.organization,
        userId: fixture.ids.owner,
        productSlug: 'nessie',
      },
    },
    data: { uoaTokenVersion: 5 },
  })
  fixture.signIn('owner', identity)
  fixture.actAs('owner')
  return identity
}

/** A second valid UOA team and its named product project, bound from creation. */
export const createOtherBoundTeam = async (fixture: BriefApiFixture, label: string) => {
  const externalTeamId = `uoa-team-${randomUUID()}`
  const anchor = await fixture.prisma.project.create({
    data: { name: null, organizationId: fixture.ids.organization },
  })
  const team = await fixture.prisma.team.create({
    data: {
      name: null,
      projectId: anchor.id,
      externalOrgId: fixture.identity.organizationId,
      externalTeamId,
    },
  })
  await fixture.prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  const project = await fixture.prisma.project.create({
    data: { name: label, organizationId: fixture.ids.organization, teamId: team.id },
  })
  return { teamId: team.id, projectId: project.id, externalTeamId }
}
