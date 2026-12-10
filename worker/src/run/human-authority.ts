import { prepareConfiguredMachineAuthority } from './configured-authority.js'
import { resolveChannelOwningTeamId } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, consumePrivateTicketOwnerGrant, privateTicketOwnerGrantForActor,
  createUoaHumanAdmission, prepareActorHumanAuthority, QueueRetryAfterError, type HumanAuthorityAdmission,
  type HumanAuthorityDecision, type UoaAssuranceResolver } from '@nessie/runtime'
import { AgentReminderAuthorizationSchema, AGENT_REMINDER_PURPOSE, MAILBOX_DELIVERY_PURPOSE,
  matchesActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'

/** A tool consumes the run's receipt after its own reads; never start one nearly spent. */
const TOOL_RECEIPT_MIN_MS = 20_000

/** Preserves the queue item, its retry budget and historical effect receipts. */
export class HumanAuthorityDeferredError extends QueueRetryAfterError {
  readonly fatalToolExecution = true
  constructor(readonly authorityStatus: 'denied' | 'unavailable') {
    super(authorityStatus === 'denied'
      ? 'This work needs its original author to sign in and authorize it again.'
      : 'Current sign-in authority is unavailable. This work will retry.',
    authorityStatus === 'denied' ? 300_000 : 30_000,
    { reason: authorityStatus === 'denied' ? 'uoa_reauthorization_required' : 'uoa_authority_unavailable' })
  }
}

export type WorkerHumanAuthorityDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  uoaAssuranceResolver?: UoaAssuranceResolver
}

/** Refresh captured identity proof without restoring ambient project routing. */
const refreshActorAuthority = (
  actor: AuthorizedActionContext, prepared: AuthorizedActionContext,
): void => {
  const projectId = actor.tenant.projectId
  Object.assign(actor, prepared)
  actor.tenant = { ...actor.tenant, projectId }
}

/** Pure product-owned machine bindings only; no human proof preparation or HTTP. */
export const assertWorkerMachineAuthority = async (
  prisma: Pick<PrismaClient, 'agent' | 'agentReminder'>, actorContext: AuthorizedActionContext,
): Promise<{ status: 'machine' }> => {
  const context = structuredClone(actorContext)
  const teamId = context.tenant.teamId ?? context.actionContext.teamId
  if (context.actor.actorType !== 'agent' || context.actionContext.effectiveUserId
    || context.actionContext.authorizerOrigin) throw new HumanAuthorityDeferredError('denied')
  if (context.actor.actorType === 'agent' && !context.actionContext.uoaIdentity && teamId
    && context.actionContext.machinePurpose === 'agent.reminder'
    && context.actionContext.purpose === AGENT_REMINDER_PURPOSE && context.actionContext.machineSourceId
    && context.actionContext.threadId) {
    const reminder = await prisma.agentReminder.findFirst({ where: { id: context.actionContext.machineSourceId,
      agentId: context.actor.actorId, threadId: context.actionContext.threadId, status: 'fired', workId: null,
      agent: { organizationId: context.tenant.organizationId, teamId, deletedAt: null } },
    select: { id: true, authorizationOrigin: true } })
    const authorization = AgentReminderAuthorizationSchema.safeParse(reminder?.authorizationOrigin)
    if (!reminder || !authorization.success || authorization.data.kind !== 'machine') {
      throw new HumanAuthorityDeferredError('denied')
    }
    actorContext.actionContext = { ...actorContext.actionContext, machinePurpose: 'agent.reminder',
      machineSourceId: context.actionContext.machineSourceId }
    return { status: 'machine' }
  }
  // This marker is minted only by the nonhuman mailbox builder. Validate
  // the exact product agent/team binding before using its machine purpose.
  if (context.actor.actorType !== 'agent' || context.actionContext.uoaIdentity
    || context.actionContext.machinePurpose !== 'agent.mailbox_delivery'
    || context.actionContext.purpose !== MAILBOX_DELIVERY_PURPOSE || !teamId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  const agent = await prisma.agent.findFirst({ where: { id: context.actor.actorId,
    organizationId: context.tenant.organizationId, teamId, deletedAt: null }, select: { id: true } })
  if (!agent) throw new HumanAuthorityDeferredError('denied')
  return { status: 'machine' }
}

/** One captured principal for the whole attempt. No latest login or owner inference. */
export const createWorkerHumanAuthority = (
  deps: WorkerHumanAuthorityDeps, actorContext: AuthorizedActionContext,
): (() => Promise<HumanAuthorityDecision | { status: 'machine' }>) => {
  const context = structuredClone(actorContext)
  const userId = context.actionContext.effectiveUserId
    ?? (context.actor.actorType === 'user' ? context.actor.actorId : undefined)
  const teamId = context.tenant.teamId ?? context.actionContext.teamId
  const admission = deps.humanAuthorityAdmission ?? createUoaHumanAdmission(deps.prisma,
    { assuranceResolver: deps.uoaAssuranceResolver })
  return async () => {
    if (!userId) {
      if (context.actionContext.authorizerOrigin) {
        const prepared = await prepareConfiguredMachineAuthority(deps.prisma, admission, context)
        if (prepared.status !== 'allowed' || !prepared.actorContext) {
          throw new HumanAuthorityDeferredError(prepared.status === 'unavailable' ? 'unavailable' : 'denied')
        }
        refreshActorAuthority(actorContext, prepared.actorContext)
        return { status: 'machine' }
      }
      return assertWorkerMachineAuthority(deps.prisma, actorContext)
    }
    if (!teamId) throw new HumanAuthorityDeferredError('denied')
    const prepared = await prepareActorHumanAuthority(admission, context, { minRemainingMs: TOOL_RECEIPT_MIN_MS })
    if (prepared.decision.status !== 'allowed' || !prepared.actorContext) {
      throw new HumanAuthorityDeferredError(prepared.decision.status === 'unavailable' ? 'unavailable' : 'denied')
    }
    // Same attempt-owned object is used by trusted tool adapters. Symbol
    // propagation survives their object spreads, but never JSON persistence.
    const decision = prepared.decision
    refreshActorAuthority(actorContext, prepared.actorContext)
    if (decision.entitlements.kind === 'uoa') {
      actorContext.actor = { ...actorContext.actor, roles: [decision.entitlements.organizationRole] }
      actorContext.actionContext = { ...actorContext.actionContext,
        uoaTeamRoles: { ...decision.entitlements.teamRoles } }
    }
    return decision
  }
}

/** Check only routing metadata before any run or agent content is loaded. */
export const assertHumanRunScope = async (
  prisma: PrismaClient, runId: string, actor: AuthorizedActionContext,
): Promise<void> => {
  const run = await prisma.run.findUnique({ where: { id: runId }, select: {
    agentId: true, authorizationOrigin: true, authorityCapturePending: true,
    triggerMessage: { select: { role: true, userId: true, agentId: true } },
    thread: { select: { id: true, channel: { select: { id: true, organizationId: true,
      organization: { select: { externalOrgId: true } } } } } },
  } })
  if (!run) return
  const channel = run.thread.channel
  const legacyHumanTurn = run.authorizationOrigin === null && run.triggerMessage?.role === 'user'
    && !run.triggerMessage.agentId
  if ((legacyHumanTurn && (actor.actor.actorType !== 'user' || run.triggerMessage?.userId !== actor.actor.actorId))
    || (channel.organization.externalOrgId && (run.authorityCapturePending || run.authorizationOrigin === null))
    || (run.authorizationOrigin !== null && !matchesActorAuthorityReference(run.authorizationOrigin, actor))) {
    throw new HumanAuthorityDeferredError('denied')
  }
  const teamId = await resolveChannelOwningTeamId(prisma,
    { channelId: channel.id, organizationId: channel.organizationId })
  if (!teamId || teamId !== (actor.tenant.teamId ?? actor.actionContext.teamId)
    || channel.organizationId !== actor.tenant.organizationId
    || (actor.tenant.channelId && actor.tenant.channelId !== channel.id)
    || (actor.actionContext.channelId && actor.actionContext.channelId !== channel.id)
    || (actor.actionContext.threadId && actor.actionContext.threadId !== run.thread.id)
    || (actor.actionContext.agentId && actor.actionContext.agentId !== run.agentId)) {
    throw new HumanAuthorityDeferredError('denied')
  }
}

/** Prepared originals are consumed under the passed transaction; this boundary performs no HTTP. */
export const consumePreparedWorkerAuthority = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  prepared: HumanAuthorityDecision | { status: 'machine' },
): Promise<void> => {
  if (prepared.status !== 'allowed' && prepared.status !== 'machine') {
    throw new HumanAuthorityDeferredError(prepared.status === 'unavailable' ? 'unavailable' : 'denied')
  }
  if (prepared.status === 'machine' && !actor.actionContext.authorizerOrigin) {
    await assertWorkerMachineAuthority(tx, actor)
    return
  }
  const origin = actor.actionContext.authorizerOrigin
  const decision = prepared.status === 'machine' && origin
    ? await consumePrivateTicketOwnerGrant(tx, privateTicketOwnerGrantForActor(actor), {
      ownerUserId: origin.userId, organizationId: origin.organizationId, teamId: origin.teamId,
    }) : await consumeActorHumanAuthority(tx, actor)
  if (decision.status !== 'allowed') throw new HumanAuthorityDeferredError(
    decision.status === 'unavailable' || decision.status === 'expired' ? 'unavailable' : 'denied')
}
