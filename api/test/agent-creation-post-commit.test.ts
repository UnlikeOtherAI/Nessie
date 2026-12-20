import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import { AgentRecordSchema, AuthorizedActionContextSchema } from '@nessie/schemas'

import { createAgentForPerson, type AgentCreationDeps } from '../src/services/agent-creation.js'
import type { KnowledgeAccess } from '../src/services/knowledge-reader.js'

const makeActorContext = (organizationId: string, teamId: string, userId: string) =>
  AuthorizedActionContextSchema.parse({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId, teamId },
  })

const makeStubDeps = (agentId: string, now: Date): {
  deps: AgentCreationDeps
  createdCount: () => number
} => {
  let creates = 0
  const prisma = {
    organization: {
      findUnique: async () => ({ externalOrgId: null }),
    },
    user: {
      findUnique: async () => ({ uoaSub: null }),
    },
    organizationMember: {
      count: async () => 1,
    },
    agent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        creates += 1
        return {
          agentKind: 'shared',
          avatarAttachmentId: (data.avatarAttachmentId as string | undefined) ?? null,
          avatarBackgroundColor: (data.avatarBackgroundColor as string | undefined) ?? '#334155',
          avatarOrigin: (data.avatarOrigin as string | undefined) ?? 'uploaded',
          bindings: [],
          contextStrategy: 'standard',
          createdAt: now,
          defaultRunCreditCap: null,
          delegationMode: 'none',
          effort: 'medium',
          id: agentId,
          localInferenceBindingId: null,
          messages: [],
          model: null,
          modelSubscriptionId: null,
          name: String(data.name),
          ownerPrincipal: null,
          ownerUserId: (data.ownerUserId as string | undefined) ?? null,
          parentAgentId: null,
          provider: null,
          recruitKey: null,
          role: String(data.role ?? 'assistant'),
          runLimits: null,
          runs: [],
          speakingStyle: null,
          status: 'idle',
          surfacePolicy: 'shared',
          systemManaged: false,
          systemPrompt: (data.systemPrompt as string | undefined) ?? null,
          systemSlug: null,
          teamId: (data.teamId as string | undefined) ?? null,
          todosEnabled: false,
          toolPolicy: null,
          updatedAt: now,
          visibility: (data.visibility as 'private' | 'team' | undefined) ?? 'team',
          voiceName: null,
        }
      },
    },
  } as unknown as PrismaClient

  const deps = {
    config: { model: {} },
    fileService: {} as FileService,
    humanAuthority: undefined,
    ledgerIdentity: undefined,
    prisma,
    subscriptionSecrets: undefined,
  } as unknown as AgentCreationDeps

  return { deps, createdCount: () => creates }
}

test('createAgentForPerson returns the committed agent when coreKnowledge.buildViewer fails after commit', async () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const userId = randomUUID()
  const agentId = randomUUID()
  const avatarAttachmentId = randomUUID()
  const now = new Date('2026-12-20T12:00:00.000Z')
  const { deps, createdCount } = makeStubDeps(agentId, now)
  const actorContext = makeActorContext(organizationId, teamId, userId)

  const coreFailures: Array<{ agentId: string; error: unknown }> = []
  const coreKnowledge: Pick<KnowledgeAccess, 'buildViewer' | 'provider'> = {
    buildViewer: async () => {
      throw new Error('UOA entitlements timeout')
    },
    provider: {} as KnowledgeProvider,
  }

  const agent = await createAgentForPerson(
    deps,
    coreKnowledge,
    actorContext,
    {
      avatarAttachmentId,
      name: 'QA Live Stream Agent',
      role: 'assistant',
      systemPrompt: 'Help with live QA.',
      visibility: 'team',
    },
    undefined,
    (error, failedAgentId) => {
      coreFailures.push({ agentId: failedAgentId, error })
    },
  )

  assert.equal(createdCount(), 1)
  const parsed = AgentRecordSchema.parse(agent)
  assert.equal(parsed.id, agentId)
  assert.equal(parsed.name, 'QA Live Stream Agent')
  assert.equal(coreFailures.length, 1)
  assert.equal(coreFailures[0]?.agentId, agentId)
  assert.match(String(coreFailures[0]?.error), /UOA entitlements timeout/)
})

test('createAgentForPerson returns the committed agent when core document migration fails after commit', async () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const userId = randomUUID()
  const agentId = randomUUID()
  const avatarAttachmentId = randomUUID()
  const now = new Date('2026-12-20T12:00:00.000Z')
  const { deps, createdCount } = makeStubDeps(agentId, now)
  const actorContext = makeActorContext(organizationId, teamId, userId)

  const coreFailures: Array<{ agentId: string; error: unknown }> = []
  const coreKnowledge: Pick<KnowledgeAccess, 'buildViewer' | 'provider'> = {
    buildViewer: async () => ({} as Awaited<ReturnType<KnowledgeAccess['buildViewer']>>),
    // Missing migrateAgentCoreDocuments causes ensureCanonicalAgentCore to throw.
    provider: {} as KnowledgeProvider,
  }

  const agent = await createAgentForPerson(
    deps,
    coreKnowledge,
    actorContext,
    {
      avatarAttachmentId,
      name: 'QA Core Doc Failure Agent',
      role: 'assistant',
      visibility: 'team',
    },
    undefined,
    (error, failedAgentId) => {
      coreFailures.push({ agentId: failedAgentId, error })
    },
  )

  assert.equal(createdCount(), 1)
  const parsed = AgentRecordSchema.parse(agent)
  assert.equal(parsed.id, agentId)
  assert.equal(parsed.name, 'QA Core Doc Failure Agent')
  assert.equal(coreFailures.length, 1)
  assert.equal(coreFailures[0]?.agentId, agentId)
  assert.match(String(coreFailures[0]?.error), /cannot provision agent core documents/i)
})
