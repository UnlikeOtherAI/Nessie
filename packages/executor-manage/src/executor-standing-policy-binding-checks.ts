import type { PrismaClient } from '@prisma/client'
import { parseExecutorStandingPolicyExecutors } from '@nessie/db'
import { createUoaHumanAdmission, prepareActorHumanAuthority,
  type HumanAuthorityAdmission, type LiveEntitlements, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import {
  AuthorizedActionContextSchema,
  type AuthorizedActionContext,
  isAdminRole,
  ScheduledTriggerLaunchOriginSchema,
  type StandingPolicyBindRefusalReason,
  StandingPolicyPinnedTermsSchema,
  TicketWorkKickoffMetadataSchema,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

import { EXECUTOR_LOCAL_APPS_OPERATION_KEYS } from './executor-conversation-lease.js'
import { executorTakesWork } from './executor-liveness.js'
import { jobServesTicketWork } from './executor-standing-policy-fence.js'
import { loadStandingPolicyAgentPin } from './executor-standing-policy-agent.js'
import { standingPolicyMachineDigests } from './executor-standing-policy-machines.js'
import { standingPolicyLimitsOf, standingPolicyTermsDigest, standingPolicyTermsOf } from './executor-standing-policy-terms.js'

/**
 * The six checks every standing bind runs again
 * (docs/plans/2026-09-23-ticket-driven-agents/machine-access.md → "Binding at
 * each wake"), each its own refusal reason:
 *
 * 1. `policy_not_live` — the policy is `live` and names this trigger, agent
 *    and machine;
 * 2. `terms_changed` — the trigger and its agent's definition still digest to
 *    what was pinned, and the machine to its pinned descriptor digests (an
 *    agent whose definition changed also suspends the policy, `agent_changed`);
 *    and the ticket is still on the trigger's board, in no column that ends
 *    its work (`ticket_not_in_flow`);
 * 3. `author_unavailable` — the author is re-resolved live with UOA, failing
 *    closed and never from a cache, is not deactivated, can still edit the
 *    board, and the origin captured at confirm still verifies — through the
 *    author's own live stand-in once its saved proof lapsed (same team and
 *    token epoch; `resolveUoaPersonStandIn`);
 * 4. `machine_unavailable` — the machine is online, not paused or revoked,
 *    still private to the author, and the agent's assignment and grant hold;
 * 5. `channel_unavailable` — the target channel is still live, ordinary and
 *    public in the project, with the agent bound, and the run is in the work
 *    thread;
 * 6. `not_this_work` — every message the run consumes is a `ticket.work`
 *    kickoff for this record.
 *
 * No hours, spend or wake count refuses a binding: the retired policy limits
 * never stop work. `limit_reached` stays a readable reason only for audit and
 * thread rows written before.
 */

export type StandingPolicyRefusalReason = StandingPolicyBindRefusalReason

/**
 * What the run and the project's audience are told. None names the machine:
 * the work thread is a public room, and the machine is its owner's to name.
 */
export const STANDING_POLICY_REFUSAL_SENTENCES: Record<StandingPolicyRefusalReason, string> = {
  policy_not_live: 'The machine access this ticket\'s work runs under is no longer live, so no machine is bound this turn.',
  terms_changed: 'The trigger or the machine\'s reviewed configuration changed since its owner confirmed machine access, '
    + 'so no machine is bound this turn.',
  author_unavailable: 'The machines\' owner could not be confirmed as still able to give this board their machines, so no '
    + 'machine is bound this turn.',
  machine_unavailable: 'The machine is offline or no longer offers you its coding tools, so no machine is bound this turn.',
  channel_unavailable: 'This ticket\'s work thread is no longer in a public channel of the project that you are in, so no '
    + 'machine is bound this turn.',
  not_this_work: 'This turn answers something other than this ticket\'s own wake, so no machine is bound.',
  // Historical rows only: nothing refuses a binding over a limit now.
  limit_reached: 'This ticket\'s work reached one of its limits and stopped, so no machine is bound.',
  ticket_not_in_flow: 'This ticket is no longer on the trigger\'s board, or it sits in a column that ends its work, '
    + 'so no machine is bound this turn.',
  bind_failed: 'The machine could not be bound this turn because of an unexpected error; try again on a later wake.',
}

export type StandingPolicyBinderDeps = {
  /**
   * Whether the author can still edit the ticket's board: team-admin's
   * `canMemberEditProjectBoards`, handed in because that rule lives above this
   * package. `isOrganizationAdmin` is UOA's live answer, when it gave one.
   */
  canEditBoard: (input: {
    isOrganizationAdmin?: boolean
    liveEntitlements?: LiveEntitlements
    organizationId: string
    projectId: string
    userId: string
  }) => Promise<boolean>
  /** The live UOA lookup's transport; tests stand one in. */
  entitlements?: ResolveLiveEntitlementsDeps
  humanAuthorityAdmission?: HumanAuthorityAdmission
  /**
   * Whether the ticket still renders on this board, outside every column the
   * trigger ends work in: team-admin's placement rule, handed in.
   */
  ticketInFlow: (input: { boardId: string; config: unknown; taskId: string }) => Promise<boolean>
}

export type StandingBindRecord = {
  agentId: string
  executorId: string | null
  id: string
  organizationId: string
  policyId: string | null
  projectId: string
  startedByEventId: string | null
  startedByUserId: string | null
  taskId: string
  threadId: string
  triggerId: string | null
}

export type CheckedStandingPolicy = {
  authorContext: AuthorizedActionContext
  authorUserId: string
  executors: Array<{ descriptorConfigDigest: string; executorId: string; localPolicyDigest: string }>
  id: string
  triggerDigest: string
}

type Checked =
  | { ok: true; policy: CheckedStandingPolicy }
  | { agentChanged?: true; ok: false; reason: StandingPolicyRefusalReason }

const refused = (reason: StandingPolicyRefusalReason): Checked => ({ ok: false, reason })

export const prepareStandingPolicyAuthor = async (
  prisma: PrismaClient,
  input: { authorOrigin: unknown; authorUserId: string; organizationId: string; projectId: string },
  deps: StandingPolicyBinderDeps,
): Promise<AuthorizedActionContext | null> => {
  const origin = ScheduledTriggerLaunchOriginSchema.safeParse(input.authorOrigin)
  if (!origin.success || origin.data.userId !== input.authorUserId
    || origin.data.organizationId !== input.organizationId) return null
  const team = await prisma.team.findFirst({
    where: { id: origin.data.teamId, project: { id: input.projectId, organizationId: input.organizationId } },
    select: { id: true },
  })
  if (!team) return null
  const admission = deps.humanAuthorityAdmission ?? createUoaHumanAdmission(prisma, deps.entitlements)
  // The saved author proof names the author, not one login: once it lapsed, their computer's
  // grant or another open sign-in in the same team and token epoch stands in. Admission below
  // decides it live, so an epoch bump or removal from the team or organisation still ends it.
  const uoaIdentity = origin.data.uoaIdentity && admission.personStandIn
    ? await admission.personStandIn({ organizationId: input.organizationId, teamId: team.id,
      userId: input.authorUserId, uoaIdentity: origin.data.uoaIdentity })
    : origin.data.uoaIdentity
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: input.authorUserId },
    tenant: { organizationId: input.organizationId, teamId: team.id },
    actionContext: { requestId: `standing-policy:${input.authorUserId}`,
      ...(uoaIdentity ? { uoaIdentity } : {}) },
  })
  const prepared = await prepareActorHumanAuthority(admission, actor)
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) return null
  const live = prepared.decision.entitlements
  const canEdit = await deps.canEditBoard({
    organizationId: input.organizationId,
    projectId: input.projectId,
    userId: input.authorUserId,
    liveEntitlements: live,
    ...(live.kind === 'uoa' ? { isOrganizationAdmin: isAdminRole(live.organizationRole) } : {}),
  })
  return canEdit ? prepared.actorContext : null
}

const machineStillOffered = async (
  prisma: PrismaClient,
  input: { agentId: string; authorUserId: string; executorId: string; now: Date; organizationId: string },
): Promise<boolean> => {
  const executor = await prisma.executor.findFirst({
    where: { id: input.executorId, organizationId: input.organizationId, removedAt: null },
    select: {
      lastSeenAt: true, ownerPausedAt: true, pairingOwnerUserId: true, scopeKind: true, status: true,
      operationGrants: {
        where: { agentId: input.agentId, operationKey: { in: [...EXECUTOR_LOCAL_APPS_OPERATION_KEYS] }, state: 'allowed' },
        select: { operationKey: true },
      },
      privateAssignments: {
        where: { agentId: input.agentId, principalKind: 'agent', role: 'use' }, select: { id: true },
      },
    },
  })
  return Boolean(executor
    && executorTakesWork(executor, input.now)
    && executor.scopeKind === 'private' && executor.pairingOwnerUserId === input.authorUserId
    && executor.privateAssignments.length > 0
    && EXECUTOR_LOCAL_APPS_OPERATION_KEYS.every((key) => (
      executor.operationGrants.some((grant) => grant.operationKey === key))))
}

const channelStillPublic = async (
  prisma: PrismaClient,
  input: { record: StandingBindRecord; runId: string; targetChannelId: string | null },
): Promise<boolean> => {
  if (!input.targetChannelId) return false
  const [channel, thread, run] = await Promise.all([
    prisma.channel.findFirst({
      where: { archivedAt: null, deletedAt: null, id: input.targetChannelId },
      select: {
        dmKey: true, projectId: true, systemChannelType: true, type: true, visibility: true,
        _count: { select: { agentBindings: { where: { agentId: input.record.agentId } } } },
      },
    }),
    prisma.thread.findUnique({ where: { id: input.record.threadId }, select: { channelId: true } }),
    prisma.run.findUnique({ where: { id: input.runId }, select: { threadId: true } }),
  ])
  return Boolean(channel && channel.type === 'standard' && channel.visibility === 'public'
    && !channel.systemChannelType && !channel.dmKey && channel.projectId === input.record.projectId
    && channel._count.agentBindings > 0
    && thread?.channelId === input.targetChannelId && run?.threadId === input.record.threadId)
}

const consumesOnlyThisWork = async (
  prisma: PrismaClient,
  input: { job: RunExecuteJobPayload; record: StandingBindRecord; runId: string },
): Promise<boolean> => {
  const { job, record } = input
  if (!jobServesTicketWork(job, record)) return false
  const run = await prisma.run.findUnique({
    where: { id: input.runId }, select: { agentId: true, triggerMessageId: true },
  })
  if (!run || run.agentId !== record.agentId || run.triggerMessageId !== job.messageId) return false
  const ids = [...new Set([job.messageId, ...(job.batchMessageIds ?? [])])]
  const messages = await prisma.message.findMany({
    where: { id: { in: ids } },
    select: { deletedAt: true, metadata: true, role: true, threadId: true, userId: true },
  })
  return messages.length === ids.length && messages.every((message) => {
    const metadata = message.metadata && typeof message.metadata === 'object' && !Array.isArray(message.metadata)
      ? (message.metadata as Record<string, unknown>)['ticketWorkKickoff']
      : undefined
    const kickoff = TicketWorkKickoffMetadataSchema.safeParse(metadata)
    return message.role === 'system' && message.userId === null && message.deletedAt === null
      && message.threadId === record.threadId && kickoff.success && kickoff.data.workId === record.id
  })
}

export const checkStandingPolicyBindingFacts = async (
  prisma: PrismaClient,
  input: { job: RunExecuteJobPayload; record: StandingBindRecord; runId: string },
  deps: StandingPolicyBinderDeps,
  now: Date,
): Promise<Checked> => {
  const { record } = input
  const executorId = record.executorId
  const rawPolicy = record.policyId
    ? await prisma.executorStandingPolicy.findUnique({
        where: { id: record.policyId },
        select: {
          agentId: true, authorOrigin: true, authorUserId: true, id: true, organizationId: true, pinnedTerms: true,
          status: true, triggerDigest: true, triggerId: true, executors: true,
        },
      })
    : null
  const policy = rawPolicy
    ? { ...rawPolicy, executors: parseExecutorStandingPolicyExecutors(rawPolicy.executors) }
    : null
  // 1.
  if (!executorId || !policy || policy.status !== 'live' || policy.triggerId !== record.triggerId
    || policy.agentId !== record.agentId || policy.organizationId !== record.organizationId
    || !policy.executors.some((row) => row.executorId === executorId)) return refused('policy_not_live')
  // 2.
  const [trigger, digests] = await Promise.all([
    record.triggerId
      ? prisma.agentTrigger.findUnique({
          where: { id: record.triggerId },
          select: { agentId: true, config: true, enabled: true, status: true, targetChannelId: true },
        })
      : null,
    standingPolicyMachineDigests(prisma, executorId),
  ])
  const pinned = StandingPolicyPinnedTermsSchema.safeParse(policy.pinnedTerms)
  const agent = await loadStandingPolicyAgentPin(prisma, record.agentId)
  const terms = trigger && pinned.success
    ? standingPolicyTermsOf(trigger, standingPolicyLimitsOf(pinned.data), agent)
    : null
  const row = policy.executors.find((entry) => entry.executorId === executorId)
  if (pinned.success && agent && pinned.data.agent.digest !== agent.digest) {
    return { agentChanged: true, ok: false, reason: 'terms_changed' }
  }
  if (!trigger?.enabled || trigger.status !== 'active' || !terms || standingPolicyTermsDigest(terms) !== policy.triggerDigest
    || !digests || digests.descriptorConfigDigest !== row?.descriptorConfigDigest
    || digests.localPolicyDigest !== row.localPolicyDigest) return refused('terms_changed')
  if (!await deps.ticketInFlow({ boardId: terms.boardId, config: trigger.config, taskId: record.taskId })) {
    return refused('ticket_not_in_flow')
  }
  // 3.
  const authorContext = await prepareStandingPolicyAuthor(prisma, {
    authorOrigin: policy.authorOrigin, authorUserId: policy.authorUserId, organizationId: record.organizationId,
    projectId: record.projectId,
  }, deps)
  if (!authorContext) return refused('author_unavailable')
  // 4.
  if (!await machineStillOffered(prisma, {
    agentId: record.agentId, authorUserId: policy.authorUserId, executorId, now, organizationId: record.organizationId,
  })) return refused('machine_unavailable')
  // 5.
  if (!await channelStillPublic(prisma, { record, runId: input.runId, targetChannelId: trigger.targetChannelId })) {
    return refused('channel_unavailable')
  }
  // 6.
  if (!await consumesOnlyThisWork(prisma, input)) return refused('not_this_work')
  return {
    ok: true,
    policy: {
      authorContext,
      authorUserId: policy.authorUserId,
      executors: policy.executors,
      id: policy.id,
      triggerDigest: policy.triggerDigest,
    },
  }
}
