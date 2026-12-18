import type { PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import {
  extractTriggerEffectiveUserId,
  extractTriggerLaunchOrigin,
  isJsonRecord, type LiveEntitlements,
} from '@nessie/runtime'
import { HumanAuthorizationOriginSchema, readSentryWebhookSettings,
  type AgentTriggerType, type HumanAuthorizationOrigin, type UoaSessionIdentity } from '@nessie/schemas'

export type TriggerExecutionOrigin = {
  organizationId: string
  projectId?: string
  teamId?: string
  /**
   * The creator's UOA team, replayed from the trigger's launch origin.
   * Present only for schedules created once it started being captured.
   */
  uoaIdentity?: UoaSessionIdentity
  userId: string | null
  /**
   * A team-wide trigger's payer: the person who armed it
   * (docs/standards/trigger-visibility.md). The run acts as the agent, so this
   * is never its `userId`; admission asks only whether that person may still
   * authorize the team's automation.
   */
  authorizer?: HumanAuthorizationOrigin
}

/**
 * Why a fire was refused, as a stable code.
 *
 * The distinction that matters is the remedy, not the severity. An identity
 * that no longer verifies is repaired by an authorized person re-authorizing
 * the schedule — one click, no edit. Everything else here is a configuration or
 * entitlement fact the person has to go and change. Persisting the code (rather
 * than only a sentence) is what lets the surface offer the right button and the
 * alert say the right thing.
 */
export type TriggerLaunchOriginReason =
  /** The saved UOA identity is absent, stale, or no longer matches the link. */
  | 'uoa_identity_unverifiable'
  /** The saved user is no longer an active member of the saved organization. */
  | 'member_inactive'
  /** The saved team no longer belongs to the saved org/project, or user left. */
  | 'team_unreachable'
  /** The saved user can no longer read the target channel. */
  | 'channel_access_lost'
  /** The target disappeared or the shared agent is no longer bound into it. */
  | 'agent_channel_access_lost'
  /** The stored launch origin is missing, malformed, or self-inconsistent. */
  | 'launch_origin_invalid'
  | 'sentry_destination_unavailable'

/**
 * The states an authorized person can repair by re-proving who they are. Every
 * other reason needs the trigger's configuration or the person's entitlements
 * to change, so offering "Reauthorize" for them would be a dead end.
 */
const REAUTHORIZABLE_REASONS: ReadonlySet<TriggerLaunchOriginReason> = new Set([
  'uoa_identity_unverifiable',
])

export class TriggerLaunchOriginError extends Error {
  readonly code = 'TRIGGER_LAUNCH_ORIGIN_INVALID'

  readonly reason: TriggerLaunchOriginReason

  /** The sentence a person reads, without the "recreate it" advice. */
  readonly detail: string

  constructor(reason: TriggerLaunchOriginReason, detail: string) {
    const recovery = reason === 'sentry_destination_unavailable'
      ? 'Repair the Sentry destination, then resume this trigger.'
      : REAUTHORIZABLE_REASONS.has(reason)
      ? 'Sign in and reauthorize this schedule to resume it.'
      : reason === 'agent_channel_access_lost'
        ? 'Add the agent back to the channel, then resume this schedule.'
        : reason === 'channel_access_lost'
          ? 'Add the person back to the channel, then resume this schedule.'
          : reason === 'member_inactive' || reason === 'team_unreachable'
            ? 'Restore the person\'s access, then resume this schedule.'
            : 'Repair the saved launch configuration before resuming this schedule.'
    const subject = reason === 'sentry_destination_unavailable' ? 'Sentry webhook' : 'Scheduled task'
    super(`${subject} cannot run because ${detail}. ${recovery}`)
    this.name = 'TriggerLaunchOriginError'
    this.reason = reason
    this.detail = detail
  }

  /** Whether re-proving identity is the remedy, deciding the health state. */
  get isReauthorizable(): boolean {
    return REAUTHORIZABLE_REASONS.has(this.reason)
  }
}

export const resolveTriggerExecutionOrigin = (input: {
  agent: {
    organizationId: string | null
    projectId: string | null
    teamId: string | null
  }
  channelOrganizationId: string
  config: unknown
  triggerType: AgentTriggerType
}): TriggerExecutionOrigin => {
  const config = isJsonRecord(input.config) ? input.config : null
  const sentry = input.triggerType === 'webhook' ? readSentryWebhookSettings(config) : null
  const hasCreatedByUserId =
    config !== null && Object.hasOwn(config, 'createdByUserId')
  const hasLaunchOrigin =
    config !== null && Object.hasOwn(config, 'launchOrigin')
  const createdByUserId = extractTriggerEffectiveUserId(config)
  const launchOrigin = extractTriggerLaunchOrigin(config)

  if (hasCreatedByUserId || hasLaunchOrigin) {
    if (!createdByUserId || !launchOrigin) {
      throw new TriggerLaunchOriginError(
        'launch_origin_invalid',
        'its saved user or launch origin is missing or malformed',
      )
    }
    if (createdByUserId !== launchOrigin.userId) {
      throw new TriggerLaunchOriginError(
        'launch_origin_invalid',
        'its saved user does not match its immutable launch origin',
      )
    }
    if (
      launchOrigin.organizationId !== input.channelOrganizationId
      || (
        input.agent.organizationId !== null
        && launchOrigin.organizationId !== input.agent.organizationId
      )
    ) {
      throw new TriggerLaunchOriginError(
        'launch_origin_invalid',
        'its saved organization no longer matches the target',
      )
    }
    if (input.agent.teamId !== null && launchOrigin.teamId !== input.agent.teamId) {
      throw new TriggerLaunchOriginError('launch_origin_invalid', 'its saved team no longer matches its agent')
    }

    return {
      organizationId: launchOrigin.organizationId,
      ...(sentry?.projectId || launchOrigin.projectId
        ? { projectId: sentry?.projectId ?? launchOrigin.projectId } : {}),
      teamId: launchOrigin.teamId,
      // Replayed onto the run's actor context so the Ledger signer can verify
      // it against the product account link exactly as it verifies a live
      // session. Absent for schedules created before this was captured: those
      // fail closed at dispatch rather than signing as an unproven identity.
      ...(launchOrigin.uoaIdentity
        ? { uoaIdentity: launchOrigin.uoaIdentity }
        : {}),
      userId: launchOrigin.userId,
    }
  }

  if (sentry) {
    throw new TriggerLaunchOriginError('launch_origin_invalid', 'its original launch identity is missing')
  }

  const trustedAutonomousSchedule =
    config?.['createdViaTool'] === true
  const isSchedule = input.triggerType === 'scheduled' || input.triggerType === 'interval'
  // A team-wide trigger carries nobody: it acts as the agent, and the person
  // who armed it only pays for it.
  const authorizer = HumanAuthorizationOriginSchema.safeParse(config?.['authorizerOrigin'])
  if (isSchedule && !trustedAutonomousSchedule && !authorizer.success) {
    throw new TriggerLaunchOriginError(
      'launch_origin_invalid',
      'this legacy user-facing schedule has no authenticated launch origin',
    )
  }

  const organizationId =
    input.agent.organizationId ?? input.channelOrganizationId
  if (organizationId !== input.channelOrganizationId) {
    throw new TriggerLaunchOriginError(
      'launch_origin_invalid',
      'its agent organization no longer matches the target',
    )
  }
  if (authorizer.success && (authorizer.data.organizationId !== organizationId
    || (input.agent.teamId !== null && authorizer.data.teamId !== input.agent.teamId))) {
    throw new TriggerLaunchOriginError(
      'launch_origin_invalid',
      'the team it was set up in no longer matches its agent',
    )
  }

  return {
    organizationId,
    ...(input.agent.projectId ? { projectId: input.agent.projectId } : {}),
    ...(input.agent.teamId ? { teamId: input.agent.teamId } : {}),
    userId: null,
    ...(authorizer.success ? { authorizer: authorizer.data } : {}),
  }
}

export const assertTriggerExecutionOriginTenant = async (
  prisma: Pick<PrismaClient, 'organization' | 'organizationMember' | 'team' | 'project'>,
  origin: TriggerExecutionOrigin,
  liveEntitlements?: LiveEntitlements,
): Promise<void> => {
  const organization = await prisma.organization.findUnique({ where: { id: origin.organizationId },
    select: { externalOrgId: true } })
  const bound = Boolean(organization?.externalOrgId)
  const authorizedUserId = origin.userId ?? origin.authorizer?.userId
  if (bound && (!authorizedUserId || liveEntitlements?.kind !== 'uoa'
    || liveEntitlements.userId !== authorizedUserId || liveEntitlements.organizationId !== origin.organizationId
    || !origin.teamId || !liveEntitlements.teamIds.includes(origin.teamId))) {
    throw new TriggerLaunchOriginError('uoa_identity_unverifiable', 'its original authorization is no longer valid')
  }
  const localAuthorizerId = bound ? null : authorizedUserId
  const [organizationMember, team, project] = await Promise.all([
    localAuthorizerId
      ? prisma.organizationMember.findFirst({
          where: {
            deactivatedAt: null,
            organizationId: origin.organizationId,
            userId: localAuthorizerId,
          },
          select: { id: true },
        })
      : Promise.resolve(null),
    origin.teamId
      ? prisma.team.findFirst({
          where: {
            id: origin.teamId,
            ...(localAuthorizerId
              ? { members: { some: { userId: localAuthorizerId } } }
              : {}),
            project: { organizationId: origin.organizationId },
          },
          select: { id: true },
        })
      : Promise.resolve(null),
    origin.projectId
      ? prisma.project.findFirst({ where: {
          id: origin.projectId, organizationId: origin.organizationId, deletedAt: null,
          ...(origin.teamId ? projectInTeamWhere(origin.teamId, origin.userId) : {}),
        }, select: { id: true } })
      : Promise.resolve(null),
  ])

  if (localAuthorizerId && !origin.userId && (!organizationMember || !team)) {
    throw new TriggerLaunchOriginError('uoa_identity_unverifiable',
      'the person who set it up can no longer authorize it')
  }
  if (origin.userId && !bound && !organizationMember) {
    throw new TriggerLaunchOriginError(
      'member_inactive',
      'its saved user is no longer an active member of its saved organization',
    )
  }
  if (origin.teamId && !team) {
    throw new TriggerLaunchOriginError(
      'team_unreachable',
      'its saved team does not belong to its saved organization and project, '
      + 'or its saved user is no longer a member',
    )
  }
  if (origin.projectId && !project) {
    throw new TriggerLaunchOriginError('team_unreachable',
      'its saved project is no longer available inside its saved team and organization')
  }
}
