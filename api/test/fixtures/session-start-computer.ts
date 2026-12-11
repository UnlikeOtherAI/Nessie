import type { PrismaClient } from '@prisma/client'
import { ensureExecutorLogicalTools } from '@nessie/executor-manage'
import { ExecutorCapabilityDescriptorSchema } from '@nessie/schemas'

const LOCAL_APPS = ['mcp.tools', 'mcp.call'] as const

export async function seedSessionStartComputer(prisma: PrismaClient, scope: {
  agentId: string; executorId: string; organizationId: string; ownerId: string; teamId: string
}) {
  const { agentId, executorId, organizationId, ownerId, teamId } = scope
  const tools = await ensureExecutorLogicalTools(prisma, organizationId)
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId }, select: { toolPolicy: true } })
  await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: {
    ...(agent.toolPolicy as Record<string, boolean> | null ?? {}),
    ...Object.fromEntries(LOCAL_APPS.map((key) => [tools.get(key)!, true])),
  } } })
  await prisma.executor.create({ data: {
    id: executorId, organizationId, pairingOwnerUserId: ownerId, pairingTeamId: teamId, label: 'Mac',
    scopeKind: 'private', status: 'online', lastSeenAt: new Date(), profiles: ['workspace_sandbox'],
    privateAssignments: { create: [
      { principalKind: 'user', role: 'admin', userId: ownerId },
      { agentId, principalKind: 'agent', role: 'use' },
    ] },
  } })
  const descriptor = ExecutorCapabilityDescriptorSchema.parse({
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'], operationKeys: [...LOCAL_APPS],
    platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 26 },
    supervisor: 'service', sandboxBackend: 'none', localPolicyDigest: `sha256:${'5'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 2 },
    mcpServers: ['coding-sessions'],
    codingSessions: {
      agents: ['codex'], allowedToolCount: 0, configDigest: `sha256:${'c'.repeat(64)}`, environmentNames: [],
      permissionMode: { codex: 'workspace-write' }, rootNames: ['nessie'], serverName: 'coding-sessions',
    },
  })
  await prisma.executorCapabilityRevision.create({ data: {
    executorId, revision: 1, descriptor, signature: 'reviewed', localPolicyDigest: descriptor.localPolicyDigest,
    reviewStatus: 'active', reviewedByUserId: ownerId,
  } })
  await prisma.executorAgentOperationGrant.createMany({ data: LOCAL_APPS.map((operationKey) => ({
    agentId, authorizationRevision: 1, executorId, operationKey, state: 'allowed' as const,
    updatedByUserId: ownerId,
  })) })
}
