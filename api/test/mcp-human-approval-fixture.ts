import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { AgentAccessScope, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, parseProjectId } from '@nessie/schemas'
import { createUoaHumanAdmission, isAgentAccessibleToActor } from '@nessie/runtime'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import type { RouteDeps } from '../src/routes/types.js'
import { reconcileAgentCoreForPerson } from '../src/services/agent-core-reconcile.js'
import { checkPolicy } from '../src/services/policy.js'
import { draftFixture } from './agent-core-fixture.js'

export const scopes: AgentAccessScope[] = ['approvals_read', 'approvals_write', 'agents_write']

export const paired = async (prisma: PrismaClient, human: McpToolContext['actorContext'], granted = scopes) => {
  const { organizationId, projectId, teamId } = human.tenant
  const userId = human.actor.actorId
  assert.ok(projectId && teamId)
  if (!human.actionContext.uoaIdentity) await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId, userId } }, create: { projectId, userId }, update: {},
  })
  const { tokenVersion } = await prisma.user.findUniqueOrThrow({
    where: { id: userId }, select: { tokenVersion: true },
  })
  const credential = await prisma.agentAccessCredential.create({ data: {
    organizationId, teamId, projectId, userId, scopes: granted, tokenVersion,
    uoaIdentity: human.actionContext.uoaIdentity,
    expiresAt: new Date(Date.now() + 60_000), label: 'Approval tests', tokenHash: randomUUID(), tokenPrefix: 'nag1_test',
  } })
  return {
    scopes: granted, prisma, humanAuthority: createUoaHumanAdmission(prisma),
    actorContext: AuthorizedActionContextSchema.parse({ ...human,
      actionContext: { ...human.actionContext, agentCredentialId: credential.id, requestId: randomUUID() } }),
  }
}

export const coreApprovalContext = async (t: TestContext, granted = scopes) => {
  const f = await draftFixture(t, true)
  const human = { ...f.actor, tenant: { ...f.actor.tenant, projectId: parseProjectId(f.project.id) } }
  const deps = { prisma: f.prisma, fileService: f.files, knowledgeProvider: f.provider,
    isAgentAccessibleToActor: (actor: typeof f.actor, id: string) => isAgentAccessibleToActor(f.prisma, actor, id),
  } as unknown as RouteDeps
  const context: McpToolContext = {
    ...await paired(f.prisma, human, granted),
    knowledge: createKnowledgeAccess(deps),
    checkPolicy,
    encryptionKeyRing: 'mcp-approval-test-key',
    getTask: async () => null, isProjectAccessibleToActor: async () => true, spreadsheet: null,
    approvalRuntime: { announce: async () => {},
      reconcile: (actor, id, body, paired) => reconcileAgentCoreForPerson(deps, actor, id, body, paired) },
  }
  return { ...f, context }
}
