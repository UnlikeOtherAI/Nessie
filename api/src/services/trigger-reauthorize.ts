import { randomUUID } from 'node:crypto'
import { areTriggerMcpCredentialsRecovered } from '@nessie/mcp-manage'
import { selectedTeamIdOf } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  captureScheduledLaunchOrigin,
  supportInstall,
  rearmSentryWebhookDeliveries,
  sentryTriggerResumeRefusal,
  getChannelIfMember,
  mapTriggerRecord,
  normalizeNextRunAt,
  SCHEDULER_TRIGGER_TYPES,
  approvesAsCarriedPerson,
  stampCarriedAuthority,
  TRIGGER_ADMIN_AUDIENCE,
} from '@nessie/team-admin'
import {
  extractTriggerLaunchOrigin,
  isJsonRecord,
  loadLedgerIdentitySettings,
} from '@nessie/runtime'
import { SUPPORT_TRIAGE, HumanAuthorizationOriginSchema, readSentryWebhookSettings, type AgentTriggerType,
  type AuthorizedActionContext } from '@nessie/schemas'
import type { AgentTriggerRecord } from '../contracts/triggers.js'
import { triggerOperationScope, triggerOperationWhere, triggerRevisionWhere,
  type AdmittedTriggerOperation } from './trigger-operation-scope.js'
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

/**
 * Put a schedule back to work after its captured identity stopped verifying.
 *
 * This is the recovery doorway the system did not have. Previously a trigger
 * whose UOA identity drifted was flipped to `error` and could be neither fixed
 * nor removed — editing preserves the server-owned identity deliberately,
 * resuming re-armed it into the same failure, and deletion is refused once any
 * delivery exists. The advice in the error text ("recreate the schedule") was
 * not something the API could actually do.
 *
 * Deliberately NOT an automatic re-stamp on login. Proving that the same person
 * signed in somewhere is not the same as their deciding that this particular
 * dormant automation should start running again — and a credential epoch may
 * have rotated precisely because access was revoked. Recovery is an explicit,
 * audited act.
 */

export type ReauthorizeTriggerResult =
  | { kind: 'ok'; trigger: AgentTriggerRecord }
  | { kind: 'error'; code: ReauthorizeTriggerErrorCode; message: string; status: number }

export type ReauthorizeTriggerErrorCode =
  | 'TRIGGER_NOT_FOUND'
  | 'TRIGGER_NOT_REAUTHORIZABLE'
  | 'TRIGGER_REAUTHORIZE_FORBIDDEN'
  | 'TRIGGER_LAUNCH_ORIGIN_REQUIRED'
  | 'TRIGGER_UOA_IDENTITY_REQUIRED'
  | 'TRIGGER_TEAM_CHANGED'
  | 'TRIGGER_TARGET_UNREACHABLE'
  | 'TRIGGER_NOT_REARMABLE'

const failure = (
  code: ReauthorizeTriggerErrorCode,
  message: string,
  status: number,
): ReauthorizeTriggerResult => ({ kind: 'error', code, message, status })

export const reauthorizeAgentTrigger = async (
  client: PrismaClient,
  input: {
    transaction?: Prisma.TransactionClient
    actorContext: AuthorizedActionContext
    isOrganizationAdmin: boolean
    /**
     * Take ownership of somebody else's schedule, re-pointing it at the
     * caller's own team. Owner-only and never implicit: re-pointing a
     * schedule's team silently would move its billing attribution.
     */
    expectedHealthRevision?: number
    operation?: AdmittedTriggerOperation
    takeOver?: boolean
    triggerId: string
  },
): Promise<ReauthorizeTriggerResult> => {
  const prisma = (input.transaction ?? client) as PrismaClient
  const reauthorizeTransaction = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    input.transaction ? work(input.transaction) : client.$transaction(work)
  const scope = input.operation?.scope ?? triggerOperationScope(input.actorContext, input.triggerId)
  const trigger = await prisma.agentTrigger.findFirst({ where: input.operation
    ? triggerOperationWhere(scope, triggerRevisionWhere(input.operation.revision)) : triggerOperationWhere(scope) })
  if (!trigger) {
    return failure('TRIGGER_NOT_FOUND', 'Trigger not found', 404)
  }

  // A schedule carries a launch identity, and so does every Personal
  // Assistant trigger, whose fires act as its author whatever wakes them.
  const isScheduler = SCHEDULER_TRIGGER_TYPES.includes(trigger.type as AgentTriggerType)
  const sentry = trigger.type === 'webhook' && readSentryWebhookSettings(trigger.config) !== null
  const storedConfig = isJsonRecord(trigger.config) ? trigger.config : null
  const launchOrigin = extractTriggerLaunchOrigin(storedConfig)
  // A team-wide trigger acts as nobody; the identity that goes stale is its
  // payer's, the person who armed it (docs/standards/trigger-visibility.md).
  const payer = !launchOrigin && (isScheduler || trigger.type === 'webhook' || trigger.type === 'event')
    ? HumanAuthorizationOriginSchema.safeParse(storedConfig?.['authorizerOrigin']) : null
  const storedOrigin = launchOrigin ?? (payer?.success ? payer.data : null)
  if (!isScheduler && !storedOrigin) {
    return failure(
      'TRIGGER_NOT_REAUTHORIZABLE',
      'This trigger has no saved identity to reauthorize.',
      409,
    )
  }

  // Repair only what is stopped, and only for the reason repair addresses.
  //
  // Without this a call to `/reauthorize` would set `enabled=true,
  // status='active'` on ANY schedule with a stored origin — including one an
  // operator deliberately paused. That is precisely the blanket resurrection
  // used to argue against auto-healing at login; it would be no better for
  // arriving through a button.
  if (trigger.status !== 'needs_reauthorization') {
    return failure(
      'TRIGGER_NOT_REAUTHORIZABLE',
      trigger.status === 'paused'
        ? 'This schedule is paused. Resume it instead — reauthorizing repairs a '
          + 'broken identity, it does not override an operator\'s decision to stop it.'
        : 'This schedule is not waiting on reauthorization.',
      409,
    )
  }

  if (!storedOrigin) {
    return failure(
      'TRIGGER_NOT_REAUTHORIZABLE',
      'This schedule has no captured launch identity to refresh.',
      409,
    )
  }

  const actorUserId = input.actorContext.actor.actorId
  const isCreator = storedOrigin.userId === actorUserId
  if (!isCreator && !input.isOrganizationAdmin) {
    return failure(
      'TRIGGER_REAUTHORIZE_FORBIDDEN',
      'Only the person who created this schedule, or an organization owner or admin, can reauthorize it.',
      403,
    )
  }

  if (trigger.healthReason === 'connector_credential_rejected'
    && !await areTriggerMcpCredentialsRecovered(prisma, {
      triggerId: trigger.id, userId: actorUserId, organizationId: input.actorContext.tenant.organizationId,
    })) return failure('TRIGGER_NOT_REAUTHORIZABLE', 'Reconnect this routine’s connected apps before resuming.', 409)

  const captured = captureScheduledLaunchOrigin({
    actorContext: input.actorContext,
    ledgerSigningConfigured,
  })
  if (captured.kind === 'no_team') {
    return failure(
      'TRIGGER_LAUNCH_ORIGIN_REQUIRED',
      'Reauthorizing needs an authenticated user with an active team.',
      400,
    )
  }
  if (captured.kind === 'no_uoa_identity') {
    return failure(
      'TRIGGER_UOA_IDENTITY_REQUIRED',
      'Reauthorizing needs an UnlikeOtherAI SSO session. Sign in through SSO and try again.',
      400,
    )
  }

  // Re-stamp the epoch, never silently re-point the team.
  //
  // The stale part of a drifted identity is its credential epoch; the
  // organisation and team are what the schedule is attributed to and billed
  // through. Refreshing those from whoever happens to be reauthorizing would
  // move an old schedule onto a different team's account — quietly, as a side
  // effect of clicking a repair button. So a genuine team change is
  // refused and named, and taking a schedule over is a separate explicit act.
  const sameTeam =
    captured.launchOrigin.organizationId === storedOrigin.organizationId
    && captured.launchOrigin.teamId === storedOrigin.teamId
  if (sentry && !sameTeam) return failure('TRIGGER_TEAM_CHANGED',
    'A Sentry trigger must stay in its original organization and team.', 409)
  if (payer?.success && !sameTeam) return failure('TRIGGER_TEAM_CHANGED',
    'Switch to the team where this trigger was set up to reauthorize it.', 409)
  if (input.takeOver && !input.isOrganizationAdmin) {
    return failure(
      'TRIGGER_REAUTHORIZE_FORBIDDEN',
      'Only an organization owner or admin can take over a schedule, because doing so '
      + 'moves which team it is attributed to.',
      403,
    )
  }

  if (!input.takeOver) {
    if (!isCreator) {
      return failure(
        'TRIGGER_REAUTHORIZE_FORBIDDEN',
        payer?.success ? 'Somebody else authorized this trigger. Take over its authorization to rearm it.'
          : 'This schedule belongs to somebody else. Take it over explicitly to run it as yourself.',
        403,
      )
    }
    if (!sameTeam) {
      return failure(
        'TRIGGER_TEAM_CHANGED',
        'Your active team differs from the one this schedule was created in. '
        + 'Switch back to that team to reauthorize it, or take it over to move it to this one.',
        409,
      )
    }
  }

  // The identity is only as good as the reach it implies: whoever the schedule
  // will now run as must still be able to read the room it posts into. A
  // team-wide schedule runs as the agent, which is in that room already.
  if (launchOrigin && trigger.targetChannelId) {
    const channel = await getChannelIfMember(
      prisma,
      captured.launchOrigin.userId,
      captured.launchOrigin.organizationId,
      trigger.targetChannelId,
      selectedTeamIdOf({ teamId: captured.launchOrigin.teamId }),
    )
    if (!channel) {
      return failure(
        'TRIGGER_TARGET_UNREACHABLE',
        'The identity being applied cannot reach this schedule\'s target channel.',
        409,
      )
    }
  }

  // Re-arm from now, never from the occurrence it missed. A cron schedule
  // computes its next time from the previous scheduled time, so a trigger that
  // has been dead for weeks would otherwise wake up and grind through every
  // missed occurrence one sweep at a time.
  const config = isJsonRecord(trigger.config) ? { ...trigger.config } : {}
  // Anything else waits for what wakes it, and has no occurrence to re-arm.
  const nextRunAt = isScheduler
    ? normalizeNextRunAt({ config, type: trigger.type as AgentTriggerType })
    : null
  if (isScheduler && !nextRunAt) {
    return failure(
      'TRIGGER_NOT_REARMABLE',
      'This schedule has no future occurrence left — a one-off that already ran, '
      + 'or a recurrence past its end date. Give it a new schedule instead.',
      409,
    )
  }

  const refreshed = {
    ...(input.takeOver
      ? captured.launchOrigin
      : { ...storedOrigin, uoaIdentity: captured.launchOrigin.uoaIdentity }),
  }
  // Same-person repairs keep the revision so accepted deliveries remain recoverable.
  const authorityReplaced = refreshed.userId !== storedOrigin.userId
    || refreshed.organizationId !== storedOrigin.organizationId
    || refreshed.teamId !== storedOrigin.teamId || refreshed.projectId !== storedOrigin.projectId
  if (authorityReplaced) {
    config['visibilityRevision'] = randomUUID()
  }
  const support = trigger.type === 'event' && trigger.eventName === SUPPORT_TRIAGE
  if (support) config['installedByUserId'] = refreshed.userId
  // The same key it was read from: a private trigger keeps acting as a
  // person, a team-wide one keeps acting as the agent under a payer.
  const restamped = launchOrigin
    ? { ...config, createdByUserId: captured.launchOrigin.userId, launchOrigin: refreshed }
    : { ...config, authorizerOrigin: refreshed }
  // Reauthorizing is the person approving the schedule's current work as theirs, by their own act: the
  // creator again, or whoever takes it over. A schedule another person changed carries them from here on.
  const nextConfig = launchOrigin && isScheduler
    && approvesAsCarriedPerson(input.actorContext, captured.launchOrigin.userId)
    ? stampCarriedAuthority(restamped, captured.launchOrigin.userId,
      { targetChannelId: trigger.targetChannelId, targetThreadId: trigger.targetThreadId }) : restamped

  if (sentry) {
    const refusal = await sentryTriggerResumeRefusal(prisma, { ...trigger, config: nextConfig,
      organizationId: captured.launchOrigin.organizationId, actorContext: input.actorContext })
    if (refusal) return failure('TRIGGER_TARGET_UNREACHABLE', refusal, 409)
  }

  // Conditional on the state we read, so a pause landing between the read and
  // this write wins rather than being silently overwritten by a repair that
  // started earlier.
  const updated = await reauthorizeTransaction(async tx => {
    if (support) {
      const { organizationId, teamId, userId } = refreshed
      const agent = trigger.agentId && await tx.agent.findFirst({
        where: { id: trigger.agentId, organizationId, teamId }, select: { id: true, name: true },
      })
      if (!agent || !trigger.scopeRef || !sameTeam || await supportInstall.authorize!(tx, {
        organizationId, author: { userId }, scopeRef: trigger.scopeRef, agent, config,
        targetChannelId: trigger.targetChannelId, triggerId: trigger.id,
      })) return 'unreachable' as const
    }
    const claimed = await tx.agentTrigger.updateMany({
      data: {
        config: nextConfig as Prisma.InputJsonValue,
        enabled: true,
        healthDetail: null,
        healthReason: null,
        nextRunAt,
        schedulerClaimedAt: null,
        schedulerClaimId: null,
        status: 'active',
      },
      where: triggerOperationWhere(scope, triggerRevisionWhere(trigger), {
        healthRevision: input.expectedHealthRevision ?? trigger.healthRevision,
        updatedAt: trigger.updatedAt,
      }),
    })
    if (!claimed.count) return null
    if (sentry && !authorityReplaced) await rearmSentryWebhookDeliveries(tx, trigger.id)
    // The claimed row stays locked until its response is read, including after a takeover changes its owner.
    return tx.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  })
  if (updated === 'unreachable') return failure('TRIGGER_TARGET_UNREACHABLE',
    'Support triage is unavailable for this report.', 409)
  if (!updated) {
    if (!await prisma.agentTrigger.findFirst({ where: triggerOperationWhere(scope), select: { id: true } })) {
      return failure('TRIGGER_NOT_FOUND', 'Trigger not found', 404)
    }
    return failure(
      'TRIGGER_NOT_REAUTHORIZABLE',
      'This schedule changed while it was being reauthorized. Reload and try again.',
      409,
    )
  }

  return { kind: 'ok', trigger: mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE) }
}
