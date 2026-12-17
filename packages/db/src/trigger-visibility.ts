import { Prisma } from '@prisma/client'
import { UserIdSchema, type AgentTriggerType, type AgentTriggerVisibility } from '@nessie/schemas'

type VisibilityCandidate = { agentId?: string | null | undefined; config: unknown; type: AgentTriggerType }

export const triggerVisibilityOf = (trigger: VisibilityCandidate): AgentTriggerVisibility => {
  const config = typeof trigger.config === 'object' && trigger.config !== null && !Array.isArray(trigger.config)
    ? trigger.config as Record<string, unknown> : {}
  const sentryWebhook = trigger.type === 'webhook' && config['sentry'] != null
  return trigger.agentId && config['createdByUserId'] != null && !sentryWebhook ? 'private' : 'team'
}

/** A malformed private owner has no audience. */
export const privateTriggerOwnerOf = (trigger: VisibilityCandidate): string | null => {
  if (triggerVisibilityOf(trigger) !== 'private') return null
  const owner = UserIdSchema.safeParse((trigger.config as Record<string, unknown>)['createdByUserId'])
  return owner.success ? owner.data : null
}

const userIdIn = (value: unknown): string | null => {
  const parsed = UserIdSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const originUserId = (value: unknown): string | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? userIdIn((value as Record<string, unknown>)['userId']) : null

/**
 * Who set this trigger up, as its writers record it: one answer for a
 * trigger's name, a conversation's title and the Triggers tab.
 *
 * - A private trigger: its current private owner only (`createdByUserId`; a
 *   visibility change rewrites it, `trigger-visibility-change.ts`).
 * - A team trigger: the live authority first — the launch origin's person,
 *   else the authorizer's (a private trigger made team-wide), else
 *   `installedByUserId` (an internal event, `trigger-internal-event-write.ts`)
 *   — and only then `authorUserId`, which goes stale when somebody takes a
 *   trigger over (`trigger-visibility-change.ts`, `trigger-reauthorize.ts`).
 *
 * Null when nobody is recorded: a platform row, or a legacy one.
 */
export const triggerSetUpBy = (trigger: VisibilityCandidate): string | null => {
  if (triggerVisibilityOf(trigger) === 'private') return privateTriggerOwnerOf(trigger)
  const config = typeof trigger.config === 'object' && trigger.config !== null && !Array.isArray(trigger.config)
    ? trigger.config as Record<string, unknown> : {}
  return originUserId(config['launchOrigin'])
    ?? originUserId(config['authorizerOrigin'])
    ?? userIdIn(config['installedByUserId'])
    ?? userIdIn(config['authorUserId'])
}

export const isTriggerVisibleTo = (trigger: VisibilityCandidate, viewerUserId: string | null): boolean =>
  triggerVisibilityOf(trigger) === 'team' || (viewerUserId !== null && privateTriggerOwnerOf(trigger) === viewerUserId)

const NO_PERSON: Prisma.AgentTriggerWhereInput = { config: { path: ['createdByUserId'], equals: Prisma.AnyNull } }
const SENTRY_WEBHOOK: Prisma.AgentTriggerWhereInput = {
  type: 'webhook',
  config: { path: ['sentry'], not: Prisma.AnyNull },
}

/** Match the team cases explicitly because negating a JSON path comparison does not admit missing keys. */
export const teamTriggerWhere = {
  OR: [{ agentId: null }, NO_PERSON, SENTRY_WEBHOOK],
} satisfies Prisma.AgentTriggerWhereInput

export const visibleTriggerWhere = (viewerUserId: string | null): Prisma.AgentTriggerWhereInput =>
  viewerUserId === null
    ? teamTriggerWhere
    : { OR: [...teamTriggerWhere.OR, { config: { path: ['createdByUserId'], equals: viewerUserId } }] }

const absentAt = (path: string[]): Prisma.AgentTriggerWhereInput => ({ config: { path, equals: Prisma.AnyNull } })
const equalsAt = (path: string[], userId: string): Prisma.AgentTriggerWhereInput =>
  ({ config: { path, equals: userId } })

/**
 * `triggerSetUpBy(trigger) === userId` as a query, for lists that page in
 * SQL (the Triggers tab of a DM's person). Clause by clause it asks the same:
 * a private trigger's owner; else the first recorded of the launch origin's
 * person, the authorizer's, `installedByUserId` and `authorUserId`. One
 * difference, which only narrows: a recorded value that is not a user id
 * stops the chain here, where `triggerSetUpBy` reads past it.
 */
export const triggerSetUpByWhere = (userId: string): Prisma.AgentTriggerWhereInput => {
  const launch = ['launchOrigin', 'userId']
  const authorizer = ['authorizerOrigin', 'userId']
  return { OR: [
    // Private: an agent's trigger with an owner, unless it is a Sentry webhook (`triggerVisibilityOf`).
    { AND: [{ agentId: { not: null } }, equalsAt(['createdByUserId'], userId),
      { OR: [{ type: { not: 'webhook' } }, absentAt(['sentry'])] }] },
    { AND: [teamTriggerWhere, { OR: [
      equalsAt(launch, userId),
      { AND: [absentAt(launch), equalsAt(authorizer, userId)] },
      { AND: [absentAt(launch), absentAt(authorizer), equalsAt(['installedByUserId'], userId)] },
      { AND: [absentAt(launch), absentAt(authorizer), absentAt(['installedByUserId']),
        equalsAt(['authorUserId'], userId)] },
    ] }] },
  ] }
}
