import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import type { Pool } from 'pg'
import {
  resolveLiveEntitlementDecision,
  type PinnedFetch,
  type ResolveLiveEntitlementsDeps,
  type UoaDelegatedIdentitySettings,
} from '@nessie/runtime'
import type { AuthorizedActionContext, RememberCohort, UoaSessionIdentity } from '@nessie/schemas'

import type { MemorySourceAuthorityDeps } from '../src/services/memory-source-authority.js'
import { resolveMemoryAgentAuthority, resolveMemoryReadableScopeKeys } from '../src/services/memory-gate.js'
import type { MemoryActor, MemoryViewer } from '../src/services/agent-memories.js'

const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings: UoaDelegatedIdentitySettings = {
  authBaseUrl: 'https://uoa.example.test',
  clientSecret: 'memory-fixture-secret',
  configUrl: 'https://nessie.example.test/config',
  kid: 'memory-fixture',
  privateKeyPem: keyPair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  sourceDomain: 'nessie.example.test',
}

export type MemoryEntitlementFixture = { available: boolean; deps: ResolveLiveEntitlementsDeps }

export const createMemoryEntitlementFixture = (
  externalOrgId: string,
  externalTeamIds: readonly string[],
): MemoryEntitlementFixture => {
  const control: MemoryEntitlementFixture = { available: true, deps: {} }
  control.deps = {
    settings,
    resolveHost: async () => ['8.8.8.8'] as never,
    fetchImpl: (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (!control.available) return new Response('', { status: 503 })
      const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
      assert.ok(assertion, 'the live entitlement read must carry a signed subject assertion')
      return new Response(JSON.stringify({ org: {
        org_id: externalOrgId,
        org_role: 'member',
        teams: [...externalTeamIds],
        team_roles: Object.fromEntries(externalTeamIds.map((teamId) => [teamId, 'member'])),
      } }), { status: 200 })
    }) as PinnedFetch,
  }
  return control
}

export const resolveMemoryFixtureEntitlements = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; uoaIdentity: UoaSessionIdentity },
  deps: ResolveLiveEntitlementsDeps,
) => resolveLiveEntitlementDecision(prisma, input, deps)

export const memorySessionContext = (input: {
  organizationId: string
  requestId: string
  teamId: string
  uoaIdentity: UoaSessionIdentity
  userId: string
}): AuthorizedActionContext => ({
  actionContext: { requestId: input.requestId, teamId: input.teamId, uoaIdentity: input.uoaIdentity },
  actor: { actorId: input.userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: input.organizationId, teamId: input.teamId },
} as AuthorizedActionContext)

export const memoryRunActorContext = (input: {
  agentId: string
  channelId: string
  effectiveUserId: string
  organizationId: string
  projectId: string
  requestId: string
  teamId: string
  uoaIdentity: UoaSessionIdentity
}) => ({
  actionContext: {
    agentId: input.agentId, channelId: input.channelId, effectiveUserId: input.effectiveUserId,
    requestId: input.requestId, teamId: input.teamId, uoaIdentity: input.uoaIdentity,
  },
  actor: { actorId: input.effectiveUserId, actorType: 'user', roles: ['member'] },
  tenant: { channelId: input.channelId, organizationId: input.organizationId,
    projectId: input.projectId, teamId: input.teamId },
})

export const memoryUoaIdentity = (input: {
  organizationId: string
  subject: string
  teamId: string
  tokenVersion: number
}): UoaSessionIdentity => input

export const sharedMemoryCohort = (input: {
  agentId: string
  organizationId: string
  teamId: string
}): RememberCohort => ({ ...input, scope: 'shared', subject: null })

export const fileMemoryFixtureThought = async (
  pool: Pool,
  input: { agentId: string; askerId: string; content: string; messageId: string; organizationId: string;
    projectId: string; channelId: string; teamId: string; threadId: string },
): Promise<string> => {
  const id = randomUUID()
  const metadata = {
    about: 'deploys', kind: 'procedure', memory_origin: 'post_run_consolidation',
    remember_admission: 'pending', remember_agent_id: input.agentId, remember_asker_id: input.askerId,
    source_message_ids: [input.messageId], source_run_id: randomUUID(), source_task_id: randomUUID(),
    source_thread_id: input.threadId,
  }
  const vector = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
  await pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, embedding, owner_id, owner_type, audience_type, audience_id, organization_id,
       project_id, team_id, channel_id, thread_id, visibility, sensitivity_tier, importance, metadata,
       embedding_model, dims, memory_type, memory_category, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4::vector, $5, 'agent', 'channel', $6, $7, $8, $9, $6, $10, 'channel', 'normal', 0.8, $11::jsonb,
       'test-embedding', $12, 'procedural', 'fact', now(), now()
     )`,
    [id, input.content, createHash('sha256').update(`${id}:${input.content}`).digest('hex'), `[${vector.join(',')}]`,
      input.agentId, input.channelId, input.organizationId, input.projectId, input.teamId, input.threadId,
      JSON.stringify(metadata), EMBEDDING_DIMENSIONS],
  )
  return id
}

export const memoryRouteAuthority = (
  prisma: PrismaClient,
  pool: Parameters<typeof resolveMemoryReadableScopeKeys>[1],
  fixture: MemoryEntitlementFixture,
) => {
  const live = (input: { organizationId: string; userId: string; uoaIdentity: UoaSessionIdentity }) =>
    resolveMemoryFixtureEntitlements(prisma, input, fixture.deps)
  return {
    memories: {
      readableScopeKeys: async (viewer: MemoryViewer, agentId: string) => {
        const decision = await live({
          organizationId: viewer.organizationId, userId: viewer.userId, uoaIdentity: viewer.identity,
        })
        return decision.status === 'allowed'
          ? resolveMemoryReadableScopeKeys(prisma, pool, { agentId, entitlements: decision.entitlements,
            organizationId: viewer.organizationId, teamId: viewer.teamId, uoaIdentity: viewer.identity,
            userId: viewer.userId })
          : []
      },
      agentAuthority: async (actor: MemoryActor, agentId: string) => {
        const decision = await live({ organizationId: actor.organizationId, userId: actor.userId,
          uoaIdentity: actor.uoaIdentity! })
        if (decision.status !== 'allowed') return { canEdit: false, refusal: null }
        return resolveMemoryAgentAuthority(prisma, { agentId, entitlements: decision.entitlements,
          organizationId: actor.organizationId, teamId: actor.teamId, uoaIdentity: actor.uoaIdentity,
          userId: actor.userId })
      },
    },
    sourceAuthority: {
      entitlements: async (input: Parameters<NonNullable<MemorySourceAuthorityDeps['entitlements']>>[0]) => {
        const decision = await live(input)
        return decision.status === 'allowed' ? { entitlements: decision.entitlements } : decision
      },
    },
  }
}
