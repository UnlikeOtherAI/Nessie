import type { Prisma } from '@prisma/client'
import { channelInTeamWhere, conversationDeliveryWhere, EXPLICIT_START_DELIVERY, memberCanUseTeamSection,
  projectInTeamWhere } from '@nessie/db'
import { ExecutorMcpCallArgumentsSchema, isPersonAuthoredMessageMetadata, sharedAgentDmKey, STANDALONE_T3_BASE_REF_MAX,
  t3SessionTitle, type AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { z } from 'zod'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { standaloneT3Repository } from './dev-direct-repository.js'

const target = z.object({ projectId: z.string().uuid(), repository: z.string().min(1).max(474).optional(),
  baseRef: z.string().min(1).max(STANDALONE_T3_BASE_REF_MAX).optional(),
  worktree: z.string().min(1).max(STANDALONE_T3_BASE_REF_MAX).optional() })
const computerLaunch = z.object({ kind: z.literal('computer_launch'), actorId: z.string(),
  subjectId: z.string(), organizationId: z.string(), teamId: z.string() })

/** A person's typed message records its own delivery, so its run names that receipt's trigger.
 * A run started by a rule, webhook, schedule or any other trigger never matches. */
export const standaloneT3PersonRunWhere = {
  OR: [{ triggerId: null }, { triggerDelivery: { is: conversationDeliveryWhere } }],
} satisfies Prisma.RunWhereInput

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
  const [machine, run, project] = await Promise.all([
    tx.executor.count({ where: { id: executorId, organizationId, pairingOwnerUserId: owner,
      scopeKind: 'private', removedAt: null, AND: [await executorInSelectedTeamWhere(tx, { organizationId, teamId })] } }),
    tx.run.findFirst({ where: { id: runId, agentId, status: 'running', cancelRequestedAt: null,
      AND: [standaloneT3PersonRunWhere], ticketWorkId: null, delegationInvocationId: null,
      continuationOfRunId: null, restartOfRunId: null, launchParentRunId: null,
      agent: { organizationId, teamId, deletedAt: null, agentKind: 'shared', parentAgentId: null, systemManaged: false },
      thread: { channel: { organizationId,
        ...channelInTeamWhere(teamId, owner), members: { some: { userId: owner } },
        OR: [{ projectId, dmKey: null }, { dmKey: sharedAgentDmKey({ organizationId, teamId, userId: owner, agentId }),
          members: { every: { userId: owner } }, agentBindings: { every: { agentId } } }],
      } } }, select: { threadId: true, principalUserId: true,
      triggerMessage: { select: { userId: true, deletedAt: true, metadata: true } },
      triggerDelivery: { select: { source: true, status: true, payload: true } } } }),
    tx.project.count({ where: { id: projectId, organizationId, ...projectInTeamWhere(teamId, owner),
      deletedAt: null, archivedAt: null, members: { some: { userId: owner, role: { not: 'viewer' } } } } }),
  ])
  if (!machine || !run || !standaloneT3HumanOrigin(run, owner, organizationId, teamId) || !project) return null
  const available = await standaloneT3Repository(tx, { organizationId, teamId, projectId }, {
    repository, baseRef: args.tool === 't3_thread_start' ? params.data.worktree : params.data.baseRef,
  })
  return available.authority ? { authority: available.authority } : { refusal: available.guide }
}

/** The Computer shows the title it receives. The project's name is only known here. */
export async function titledT3Start<T extends { args?: unknown }>(tx: Prisma.TransactionClient, projectId: string,
  payload: T): Promise<T> {
  const args = ExecutorMcpCallArgumentsSchema.safeParse(payload.args).data
  if (args?.tool !== 't3_thread_start') return payload
  const project = await tx.project.findUniqueOrThrow({ where: { id: projectId },
    select: { name: true, abbreviation: true } })
  const { title, message } = args.arguments ?? {}
  const task = typeof title === 'string' && title.trim() ? title
    : String(message ?? '').trim().split(/\r?\n/u, 1)[0]!.slice(0, 80)
  const ticketKey = project.abbreviation
    ? new RegExp(project.abbreviation + '-\\d+', 'iu').exec(task)?.[0] ?? null : null
  return { ...payload, args: { ...args,
    arguments: { ...args.arguments, title: t3SessionTitle({ project: project.name, task, ticketKey }) } } }
}
