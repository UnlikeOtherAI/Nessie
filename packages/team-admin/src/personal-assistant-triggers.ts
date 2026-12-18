import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import { parseSystemHomeKey, type AgentTriggerType, type AuthorizedActionContext } from '@nessie/schemas'

import { WORKFLOW_TRIGGER_TYPES } from './trigger-type-availability.js'
import { canReadMailRoutingTrigger, hasMailRoutingTrigger, mailRoutingRuleMailbox, readMailRoutingViewer }
  from './mail-routing-trigger-access.js'
import { visibleTriggerWhere } from './trigger-visibility.js'

/**
 * The Personal Assistant's own triggers
 * (docs/standards/personal-assistant-tools.md → "The Personal Assistant's own
 * triggers").
 *
 * One PA row serves the whole organisation, and every fire of a PA trigger
 * acts as the person who set it up: its `createdByUserId` and `launchOrigin`
 * are stamped on every type, not only on a schedule, because a PA with nobody
 * behind it cannot do anything a person asked of it. So a PA trigger is that
 * person's, not the agent's: only they read or change it, it posts only into
 * their own PA conversation, and the organisation's trigger lists show it to
 * nobody else. Anyone else changing one would steer somebody's assistant as
 * them. A person has a PA conversation in each team they work in, and a
 * trigger belongs to the team of the one it posts into: a session in another
 * team neither lists nor reaches it (docs/standards/team-model.md).
 */

/**
 * The types a PA may hold: the ones a workflow may hold. The other two start an
 * agent's work on a ticket or a document in a project channel, and a PA
 * trigger posts only into its author's own PA conversation.
 */
export const personalAssistantTriggerTypeRefusal = (type: AgentTriggerType): string | null =>
  WORKFLOW_TRIGGER_TYPES.includes(type)
    ? null
    : `The Personal Assistant cannot hold ${type} triggers: they start work in a project channel. `
      + `Use one of: ${WORKFLOW_TRIGGER_TYPES.join(', ')}.`

/** The sentence for a PA trigger pointed anywhere but its author's own PA conversation. */
export const PERSONAL_ASSISTANT_TRIGGER_TARGET_REFUSAL =
  'A Personal Assistant trigger posts into your own Personal Assistant conversation.'

/**
 * The PA triggers this person set up — the one identity every fire of each
 * acts as — that post into their PA conversation in this team.
 */
export const personalAssistantTriggerAuthorWhere = (
  userId: string,
  teamId: string,
): Prisma.AgentTriggerWhereInput => ({
  config: { path: ['createdByUserId'], equals: userId },
  OR: [
    { targetChannel: { is: channelInTeamWhere(teamId) } },
    { targetThread: { is: { channel: channelInTeamWhere(teamId) } } },
  ],
})

export const isPersonalAssistantAgent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { agentId: string; organizationId: string },
): Promise<boolean> =>
  (await prisma.agent.count({
    where: {
      agentKind: 'personal_assistant',
      id: input.agentId,
      organizationId: input.organizationId,
      systemManaged: true,
    },
  })) > 0

/** This person's own PA conversation in this team, and nobody else's. */
export const isOwnPersonalAssistantChannel = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { channelId: string; organizationId: string; teamId: string; userId: string },
): Promise<boolean> => {
  const channel = await prisma.channel.findFirst({
    where: {
      deletedAt: null,
      id: input.channelId,
      members: { some: { userId: input.userId } },
      organizationId: input.organizationId,
      systemChannelType: 'personal_assistant',
    },
    select: { dmKey: true },
  })
  const home = parseSystemHomeKey(channel?.dmKey)
  return home?.kind === 'personal_assistant'
    && home.organizationId === input.organizationId
    && home.userId === input.userId
    && home.teamId === input.teamId
}

/**
 * Whose triggers on this agent the caller may manage: on an agent they can
 * reach (`authorUserId: null`), every team-wide one and the private ones that
 * are their own; on the Personal Assistant only the ones they set up. `null`
 * is no agent of theirs, answered as not found.
 *
 * The PA arm is decided first and never falls through to the other: it is
 * the one agent every trigger of which belongs to one person.
 */
export type AgentTriggerHolder = (
  /**
   * `viewerUserId` is whose private triggers are read with the team-wide ones
   * (docs/standards/trigger-visibility.md). Left out or null it is nobody's:
   * a token, an agent, or a caller that forgot reads the team's alone.
   */
  | {
    authorUserId: null; viewerUserId?: string | null; teamId?: string
    /**
     * Narrows to what a person who is not an owner or admin reads of the
     * agent in their own DM with it: the triggers they set up that post into
     * that DM, as `ownDirectRoomTriggerHolder` (api) builds it. Others'
     * sources reach them by kind only, through the conversation's sources list.
     */
    ownDirectRoom?: Prisma.AgentTriggerWhereInput
  }
  /** The PA arm: the author, in the team whose PA conversation the triggers post into. */
  | { authorUserId: string; teamId: string }
) & { mailboxRules?: Prisma.AgentTriggerWhereInput }

export const resolveAgentTriggerHolder = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  agentId: string,
): Promise<AgentTriggerHolder | null> => {
  const organizationId = actorContext.tenant.organizationId
  if (await isPersonalAssistantAgent(prisma, { agentId, organizationId })) {
    return actorContext.actor.actorType === 'user'
      ? { authorUserId: actorContext.actor.actorId, teamId: selectedTeamIdOf(actorContext.tenant) }
      : null
  }
  return (await isAgentAccessibleToActor(prisma, actorContext, agentId))
    ? { authorUserId: null, teamId: selectedTeamIdOf(actorContext.tenant), viewerUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null }
    : null
}

/**
 * Why a create on the Personal Assistant is refused, in the words the route
 * answers with, before `createAgentTrigger` refuses the same again underneath.
 */
export const personalAssistantTriggerCreateRefusal = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    targetChannelId?: string | undefined
    targetThreadId?: string | undefined
    /** The selected team: the trigger posts into the author's PA conversation there. */
    teamId: string
    type: AgentTriggerType
    userId: string
  },
): Promise<{ code: string; field: 'targetChannelId' | 'type'; message: string } | null> => {
  const typeRefusal = personalAssistantTriggerTypeRefusal(input.type)
  if (typeRefusal) return { code: 'TRIGGER_TYPE_UNAVAILABLE', field: 'type', message: typeRefusal }
  const channelId = input.targetChannelId ?? (input.targetThreadId
    ? (await prisma.thread.findUnique({ where: { id: input.targetThreadId }, select: { channelId: true } }))?.channelId
    : undefined)
  const own = channelId !== undefined && await isOwnPersonalAssistantChannel(prisma, {
    channelId, organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
  })
  return own
    ? null
    : { code: 'TRIGGER_TARGET_INVALID', field: 'targetChannelId', message: PERSONAL_ASSISTANT_TRIGGER_TARGET_REFUSAL }
}

/**
 * One trigger on an agent, through the same holder rule as its agent's list.
 * Whose a mail rule is comes before the email authority: with that down, only
 * somebody whose rule it may be hears so, and to anyone else it is absent.
 */
export const isAgentTriggerAccessibleToActor = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  trigger: { agentId: string; id: string },
): Promise<boolean> => {
  const holder = await resolveAgentTriggerHolder(prisma, actorContext, trigger.agentId)
  if (!holder) return false
  const row = await prisma.agentTrigger.findFirst({ where: { id: trigger.id, agentId: trigger.agentId },
    select: { id: true, agentId: true, config: true } })
  if (!row) return false
  const holds = async () => (await prisma.agentTrigger.count({
    where: {
      AND: [
        { agentId: trigger.agentId, id: trigger.id },
        // Reaching the agent reaches its team-wide triggers; a private one is its owner's alone.
        holder.authorUserId === null
          ? visibleTriggerWhere(holder.viewerUserId ?? null)
          : personalAssistantTriggerAuthorWhere(holder.authorUserId, holder.teamId),
      ],
    },
  })) > 0
  if (!hasMailRoutingTrigger(row.config)) return holds()
  if (actorContext.actor.actorType !== 'user') return false
  const person = { organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId }
  // On a shared agent the rule's mailbox says whose it is, not its visibility.
  if (holder.authorUserId !== null && !await holds()) return false
  if (!await mailRoutingRuleMailbox(prisma, person, row)) return false
  const viewer = await readMailRoutingViewer(prisma, person, actorContext)
  return viewer !== null && canReadMailRoutingTrigger(prisma, viewer, row)
}
