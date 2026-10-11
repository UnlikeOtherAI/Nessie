import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere } from '@nessie/db'
import { BrowserTargetSchema, ExecutorCapabilityDescriptorSchema, ExecutorLocalMcpReportSchema,
  type AuthorizedActionContext, type BrowserTarget } from '@nessie/schemas'
import { getExecutorForUser } from './executor-records.js'
import { resolveExecutorAvailability } from './availability.js'
import { resolveExecutorScopeFacts } from './executor-scope-facts.js'
import { resolveExecutorSharedAccess } from './executor-shared-access.js'
import { executorHeartbeatCutoff } from './executor-liveness.js'

export type BrowserConversationScope = { agentId: string; projectId: string | null }
/** Two 120-second reporter sweeps plus a minute of transport headroom. */
export const BROWSER_CATALOG_FRESHNESS_MS = 300_000

/** Reviewed facts only: no probe here may launch a browser or attach an endpoint.
 * The pairing team fences metadata before person visibility and agent grants. */
export const listConfiguredExecutorBrowsers = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, conversation?: BrowserConversationScope,
  now = new Date(),
): Promise<BrowserTarget[]> => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return []
  const userId = actor.actor.actorId
  const rows = await prisma.executor.findMany({
    where: { organizationId: actor.tenant.organizationId, pairingTeamId: actor.tenant.teamId, removedAt: null },
    include: { capabilityRevisions: { orderBy: { revision: 'desc' }, take: 1 },
      privateAssignments: true,
      operationGrants: { where: { agentId: conversation?.agentId ?? { in: [] },
        operationKey: { in: ['mcp.tools', 'mcp.call'] } } } },
    orderBy: { label: 'asc' }, take: 100,
  })
  const agent = conversation ? await prisma.agent.findFirst({
    where: { id: conversation.agentId, organizationId: actor.tenant.organizationId,
      ...agentWorkingInTeamWhere(actor.tenant.teamId) },
    select: { toolPolicy: true },
  }) : null
  const policy = agent?.toolPolicy && typeof agent.toolPolicy === 'object' && !Array.isArray(agent.toolPolicy)
    ? agent.toolPolicy as Record<string, unknown> : {}
  const tools = conversation ? await prisma.toolRegistryEntry.findMany({
    where: { organizationId: actor.tenant.organizationId, scopeKey: 'executor', source: 'executor',
      toolId: { in: ['executor.mcp.tools', 'executor.mcp.call'] } }, select: { id: true, toolId: true },
  }) : []
  const projectMember = conversation?.projectId ? Boolean(await prisma.projectMember.findFirst({
    where: { projectId: conversation.projectId, userId, project: { organizationId: actor.tenant.organizationId } },
    select: { id: true },
  })) : false
  const targets: BrowserTarget[] = []
  for (const row of rows) {
    const visible = await getExecutorForUser(prisma, actor, row.id)
    if (!visible) continue
    const latest = row.capabilityRevisions[0]
    const descriptor = ExecutorCapabilityDescriptorSchema.safeParse(latest?.descriptor)
    if (!descriptor.success || !latest) continue
    const online = row.status === 'online' && row.lastSeenAt !== null && row.lastSeenAt >= executorHeartbeatCutoff(now)
    const sharedUse = (await resolveExecutorSharedAccess(prisma, row.id, userId, conversation?.projectId)).use
    const personCanUse = row.scopeKind === 'private'
      ? visible.access.privateAssignment !== 'none' || sharedUse
      : row.scopeKind === 'project' ? visible.access.projectRole !== null || sharedUse : true
    let agentCanUse = true
    if (conversation) agentCanUse = Boolean(agent) && (['mcp.tools', 'mcp.call'] as const).every(operationKey =>
      resolveExecutorAvailability({
        executorStatus: online ? 'online' : 'offline', descriptorApproved: latest.reviewStatus === 'active',
        localPolicyAllows: descriptor.data.operationKeys.includes(operationKey),
        logicalToolAllowed: policy[tools.find(tool => tool.toolId === `executor.${operationKey}`)?.id ?? ''] === true,
        operationGrantState: row.operationGrants.find(grant => grant.operationKey === operationKey)?.state ?? null,
        scope: resolveExecutorScopeFacts(row, userId, conversation.agentId,
          { projectId: conversation.projectId, projectMember, sharedUse }),
      }).available)
    const report = ExecutorLocalMcpReportSchema.safeParse(row.localMcp)
    for (const fact of descriptor.data.browserTargets ?? []) {
      const status = report.success ? report.data.find(server => server.server === fact.handle) : undefined
      const observed = status && Date.parse(status.observedAt) >= now.getTime() - BROWSER_CATALOG_FRESHNESS_MS
        ? status : undefined
      const usable = online && latest.reviewStatus === 'active' && personCanUse && agentCanUse && observed?.available === true
      targets.push(BrowserTargetSchema.parse({
        reference: { provider: 'executor', executorId: row.id, handle: fact.handle },
        label: fact.label, computerLabel: row.label, modelReady: false, modelInstalled: false,
        status: !online ? row.status === 'paused' ? 'paused' : 'offline' : usable ? 'configured' : 'unavailable',
        usable, ...(!usable ? { reason: !online ? 'offline' : !personCanUse || !agentCanUse ? 'agent_access'
          : observed && !observed.available && observed.reason === 'not_installed' ? 'not_installed' : 'not_ready' } : {}),
      }))
    }
  }
  return targets
}
