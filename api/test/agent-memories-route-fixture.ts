import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createRememberClient } from '@nessie/memory'
import { UoaDelegatedIdentityError } from '@nessie/runtime'
import type { AuthorizedActionContext, RememberCohort } from '@nessie/schemas'

import { captureRunAuthorityOrigin } from '@nessie/db'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'
import { registerAgentMemoryRoutes } from '../src/routes/agent-memories.js'
import type { AgentMemoriesDeps } from '../src/services/agent-memories.js'
import {
  createRememberStub,
  rememberKeyResolver,
  testRememberConnection,
} from './remember-stub.js'

/**
 * The Memories view and its connection, against a memory service stand-in
 * that verifies Nessie's signed requests and calls the source check back the
 * way remember.ninja does (`remember-stub.ts`).
 */

export const organizationId = '00000000-0000-4000-8000-00000000a001'
export const teamA = '00000000-0000-4000-8000-00000000a002'
export const teamB = '00000000-0000-4000-8000-00000000a003'
export const ana = '00000000-0000-4000-8000-00000000a004'
export const agentId = '00000000-0000-4000-8000-00000000a005'
export const otherAgentId = '00000000-0000-4000-8000-00000000a006'
export const chanA = '00000000-0000-4000-8000-00000000a007'
export const chanSecret = '00000000-0000-4000-8000-00000000a008'
export const chanB = '00000000-0000-4000-8000-00000000a009'
export const EXT_ORG = 'uoa-org'
export const EXT_A = 'uoa-team-a'
export const EXT_B = 'uoa-team-b'
export const SUBJECT = `uoa-${ana}`

const identityIn = (externalTeamId: string) =>
  ({ organizationId: EXT_ORG, subject: SUBJECT, teamId: externalTeamId, tokenVersion: 3 })

const actorIn = (teamId: string, externalTeamId: string): AuthorizedActionContext => ({
  actionContext: { requestId: `req-${randomUUID()}`, teamId, uoaIdentity: identityIn(externalTeamId) },
  actor: { actorId: ana, actorType: 'user', roles: ['member'] },
  tenant: { organizationId, teamId },
} as AuthorizedActionContext)

/** What Ana may open in each team: the one memory gate's answer, fixed for these routes. */
export const readableFor = (teamId: string): string[] => teamId === teamA
  ? [`user:${ana}`, `channel:${chanA}`, `team:${teamA}`, `organization:${organizationId}`]
  : [`user:${ana}`, `channel:${chanB}`, `team:${teamB}`, `organization:${organizationId}`]

export const personal = (externalTeamId: string, agent: string | null = null): RememberCohort =>
  ({ agentId: agent, organizationId: EXT_ORG, scope: 'personal', subject: SUBJECT, teamId: externalTeamId })
export const shared = (externalTeamId: string, agent = agentId): RememberCohort =>
  ({ agentId: agent, organizationId: EXT_ORG, scope: 'shared', subject: null, teamId: externalTeamId })

export type Harness = {
  actor: AuthorizedActionContext
  actorFor: (teamId: string, externalTeamId: string) => AuthorizedActionContext
  captureRun: (id: string) => Promise<void>
  revokeOriginal: () => Promise<void>
  withHealthySuccessor: (body: () => Promise<void>) => Promise<void>
  app: FastifyInstance
  authority: { canEdit: boolean }
  refuseWrite: { value: boolean }
  stub: ReturnType<typeof createRememberStub>
  updates: unknown[]
}

export const harness = async (t: test.TestContext,
  options: { configured?: boolean; leak?: boolean } = {}): Promise<Harness> => {
  const authorityDb = new PrismaClient()
  await authorityDb.organization.create({ data: { id: organizationId, externalOrgId: EXT_ORG } })
  await authorityDb.user.create({ data: { id: ana, uoaSub: SUBJECT } })
  const anchor = await authorityDb.project.create({ data: { organizationId, name: 'Memory route fixture' } })
  for (const [id, externalTeamId] of [[teamA, EXT_A], [teamB, EXT_B]]) {
    await authorityDb.team.create({ data: { id, externalOrgId: EXT_ORG, externalTeamId, projectId: anchor.id } })
  }
  const canonical = await createCanonicalUoaAuthorityFixture(authorityDb, { externalOrgId: EXT_ORG,
    teams: [{ externalTeamId: EXT_A, name: 'Developers' }, { externalTeamId: EXT_B, name: 'Team B' }] },
  [{ id: ana, name: 'Ana', role: 'member' }])
  const actorFor = (teamId: string, externalTeamId: string) => ({ ...actorIn(teamId, externalTeamId),
    actionContext: { requestId: randomUUID(), teamId, uoaIdentity: canonical.identityFor(ana, externalTeamId) } })
  t.after(async () => {
    await app.close()
    await canonical.close()
    await authorityDb.organization.deleteMany({ where: { id: organizationId } })
    await authorityDb.user.deleteMany({ where: { id: ana } })
    await authorityDb.$disconnect()
  })
  const authority = { canEdit: true }
  const refuseWrite = { value: false }
  const updates: unknown[] = []
  const state = { actor: actorFor(teamA, EXT_A) } as { actor: AuthorizedActionContext }
  const app = Fastify()
  const stub = createRememberStub({ app: () => app, leak: options.leak })
  const prisma = {
    agent: {
      findFirst: async ({ where }: { where: { id: string } }) => [agentId, otherAgentId].includes(where.id)
        ? { id: where.id, memoryEnabled: false, organizationId, ownerUserId: null, systemManaged: false, visibility: 'team' }
        : null,
      update: async (input: unknown) => { updates.push(input) },
    },
    channel: {
      findMany: async ({ where }: { where: { id: { in: string[] }; teamId: string } }) =>
        [{ dmKey: null, id: chanA, label: 'general', teamId: teamA }, { dmKey: null, id: chanB, label: 'roadmap', teamId: teamB }]
          .filter((channel) => where.id.in.includes(channel.id) && channel.teamId === where.teamId),
    },
    productAccountLink: {
      findFirst: async ({ where }: { where: { organizationId: string; uoaSub: string } }) =>
        where.uoaSub === SUBJECT && where.organizationId === organizationId
          ? { uoaTokenVersion: 3, userId: ana }
          : null,
    },
    project: { findMany: async () => [] },
    team: {
      findFirst: async ({ where }: { where: { id: string } }) => where.id === teamA
        ? { externalOrgId: EXT_ORG, externalTeamId: EXT_A }
        : where.id === teamB ? { externalOrgId: EXT_ORG, externalTeamId: EXT_B } : null,
      findMany: async () => [{ id: teamA, name: 'Developers' }],
    },
  } as unknown as PrismaClient
  const delegation = {
    requestHeaders: async (_attribution: unknown, input: { delegationScope: string }) => {
      if (refuseWrite.value && input.delegationScope === 'memory.write') {
        throw new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'no delegation', { code: null, kind: 'refused', status: 403 })
      }
      return { 'X-Nessie-Context': 'ignored', 'X-UOA-Delegation': `uoa.${input.delegationScope}` }
    },
  }
  const configured = options.configured !== false
  const memories: AgentMemoriesDeps = {
    agentAuthority: async () => ({ canEdit: authority.canEdit, refusal: authority.canEdit ? null : 'Only its owner can change it.' }),
    client: configured
      ? createRememberClient({ connection: testRememberConnection, delegation, fetch: stub.fetch })
      : null,
    connection: configured ? testRememberConnection : null,
    pool: {} as AgentMemoriesDeps['pool'],
    prisma,
    readableScopeKeys: async (viewer) => readableFor(viewer.teamId),
  }
  registerAgentMemoryRoutes(app, {
    humanAuthority: canonical.humanAuthority,
    isAgentAccessibleToActor: async () => true,
    memories,
    rememberKeys: rememberKeyResolver,
    requireActorContext: () => state.actor,
    sourceAuthority: {
      agentAuthority: async () => ({ canEdit: authority.canEdit }),
      prisma: authorityDb,
      readableScopeKeys: async ({ teamId }) => readableFor(teamId),
    },
  } as Parameters<typeof registerAgentMemoryRoutes>[1])
  return {
    get actor() { return state.actor },
    set actor(value) { state.actor = value },
    app, authority, refuseWrite, stub, updates, actorFor,
    revokeOriginal: async () => { await authorityDb.uoaAssuranceCredential.update({ where: {
      id: canonical.identityFor(ana, EXT_A).assuranceCredentialId }, data: { revokedAt: new Date() } }) },
    withHealthySuccessor: async body => {
      const successor = await createCanonicalUoaAuthorityFixture(authorityDb, { externalOrgId: EXT_ORG,
        teams: [{ externalTeamId: EXT_A, name: 'Developers' }] }, [{ id: ana, name: 'Ana', role: 'member' }])
      try {
        const source = actorFor(teamA, EXT_A)
        source.actionContext.uoaIdentity = successor.identityFor(ana, EXT_A)
        const prepared = await successor.prepare(source)
        assert.ok(prepared.actorContext, 'the later independent sign-in is healthy')
        await body()
      } finally { await successor.close() }
    },
    captureRun: async id => {
      const agent = await authorityDb.agent.upsert({ where: { id: agentId },
        create: { id: agentId, organizationId, teamId: teamA, name: 'Memory agent' }, update: {} })
      const room = await authorityDb.channel.upsert({ where: { id: chanA },
        create: { id: chanA, organizationId, projectId: anchor.id, teamId: teamA, label: 'Memory room',
          slug: `memory-${organizationId}` }, update: {} })
      const thread = await authorityDb.thread.create({ data: { channelId: room.id } })
      const run = await authorityDb.run.create({ data: { id, agentId: agent.id, threadId: thread.id } })
      const prepared = await canonical.prepare(actorFor(teamA, EXT_A))
      assert.ok(prepared.actorContext)
      await captureRunAuthorityOrigin(authorityDb, run.id, prepared.actorContext)
    },
  } as Harness
}

