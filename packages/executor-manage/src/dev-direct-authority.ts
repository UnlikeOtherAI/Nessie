import type { Prisma } from '@prisma/client'
import { channelInTeamWhere, EXPLICIT_START_DELIVERY, memberCanUseTeamSection, projectInTeamWhere } from '@nessie/db'
import { ExecutorMcpCallArgumentsSchema, ExecutorStandaloneT3AuthoritySchema, isPersonAuthoredMessageMetadata,
  readRepositorySource, repositoryVerified, sharedAgentDmKey, type AuthorizedActionContext,
  type RepositorySource } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { z } from 'zod'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

const target = z.object({ projectId: z.string().uuid(), repository: z.string().optional() })
const computerLaunch = z.object({ kind: z.literal('computer_launch'), actorId: z.string(),
  subjectId: z.string(), organizationId: z.string(), teamId: z.string() })

export const standaloneT3HumanOrigin = (run: {
  threadId: string; principalUserId: string | null;
  triggerMessage: { userId: string | null; deletedAt: Date | null; metadata: unknown } | null;
  triggerDelivery: { source: string | null; status: string; payload: unknown } | null;
}, owner: string, organizationId: string, teamId: string) => {
  if (!run.triggerMessage || run.triggerMessage.deletedAt || run.triggerMessage.userId !== owner
    || run.principalUserId && run.principalUserId !== owner) return false
  if (isPersonAuthoredMessageMetadata(run.triggerMessage.metadata)) return true
  if (run.triggerDelivery?.source !== EXPLICIT_START_DELIVERY || run.triggerDelivery.status !== 'delivered') return false
  const receipt = computerLaunch.safeParse(run.triggerDelivery.payload).data
  return receipt?.actorId === owner && receipt.teamId === teamId && receipt.organizationId === organizationId
    && receipt.subjectId === run.threadId
}

/** Only freshly admitted human requests for a verified repository in the selected team get a host permit. */
export async function standaloneT3Authority(tx: Prisma.TransactionClient, executorId: string,
  runId: string, agentId: string, owner: string, actor: AuthorizedActionContext | undefined, rawArgs: unknown) {
  const args = ExecutorMcpCallArgumentsSchema.safeParse(rawArgs).data
  if (args?.server !== 't3-code') return undefined
  if (!['t3_thread_start', 't3_project_checkout', 'orchestrator_capabilities'].includes(args.tool)) return null
  const params = target.safeParse(args.arguments)
  if (!params.success || !actor || actor.actor.actorType !== 'user' || actor.actor.actorId !== owner) return null
  const { organizationId, teamId } = actor.tenant
  const { projectId, repository } = params.data
  if (!teamId || actor.actionContext.teamId && actor.actionContext.teamId !== teamId
    || !await memberCanUseTeamSection(tx, teamId, owner, 'dev')
    || !actor.actionContext.uoaIdentity && !await tx.teamMember.count({ where: { teamId, userId: owner } })) return null
  if (actor.actionContext.uoaIdentity) {
    const current = await consumeActorHumanAuthority(tx, actor)
    if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
      || !current.entitlements.teamIds.includes(teamId)) return null
  }
  const [machine, run, project, candidates] = await Promise.all([
    tx.executor.count({ where: { id: executorId, organizationId, pairingOwnerUserId: owner,
      scopeKind: 'private', removedAt: null, AND: [await executorInSelectedTeamWhere(tx, { organizationId, teamId })] } }),
    tx.run.findFirst({ where: { id: runId, agentId, status: 'running', cancelRequestedAt: null,
      ticketWorkId: null, triggerId: null, delegationInvocationId: null,
      continuationOfRunId: null, restartOfRunId: null, launchParentRunId: null,
      agent: { organizationId, teamId, deletedAt: null, agentKind: 'shared', parentAgentId: null, systemManaged: false },
      thread: { channel: { organizationId,
        ...channelInTeamWhere(teamId), members: { some: { userId: owner } },
        OR: [{ projectId, dmKey: null }, { dmKey: sharedAgentDmKey({ organizationId, teamId, userId: owner, agentId }),
          members: { every: { userId: owner } }, agentBindings: { every: { agentId } } }],
      } } }, select: { threadId: true, principalUserId: true,
      triggerMessage: { select: { userId: true, deletedAt: true, metadata: true } },
      triggerDelivery: { select: { source: true, status: true, payload: true } } } }),
    tx.project.count({ where: { id: projectId, organizationId, ...projectInTeamWhere(teamId),
      deletedAt: null, archivedAt: null, members: { some: { userId: owner, role: { not: 'viewer' } } } } }),
    tx.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId, enabled: true, status: 'active',
      agent: { organizationId, deletedAt: null }, targetChannel: { organizationId, projectId } },
    select: { config: true }, take: 101 }),
  ])
  if (!machine || !run || !standaloneT3HumanOrigin(run, owner, organizationId, teamId)
    || !project || candidates.length > 100) return null
  const verified = new Map<string, RepositorySource>()
  for (const candidate of candidates) {
    const source = readRepositorySource(candidate.config)
    if (!source || source.teamId !== teamId || source.projectId !== projectId || !repositoryVerified(source)
      || repository && source.repository !== repository) continue
    verified.set(JSON.stringify([source.host, source.repository, source.base]), source)
  }
  if (verified.size !== 1) return null
  const [source] = verified.values()
  return ExecutorStandaloneT3AuthoritySchema.safeParse({ teamId, projectId, host: source!.host,
    repository: source!.repository, baseRef: 'origin/' + source!.base }).data ?? null
}
