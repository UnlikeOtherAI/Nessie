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
