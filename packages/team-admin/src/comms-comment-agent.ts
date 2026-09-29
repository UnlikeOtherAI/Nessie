import type { PrismaClient } from '@prisma/client'
import {
  SOCIAL_PAGE_COMMENT_EVENT,
  type AuthorizedActionContext,
  type ClientsCommentAgent,
  type ClientsCommentAgentRecord,
  type CommsEndpointAgentCandidates,
} from '@nessie/schemas'

import {
  ClientsAgentError,
  listChannelAgentCandidates,
  readChannelAgent,
  setChannelAgent,
  stopChannelAgent,
  type ChannelAgentChoice,
  type ChannelAgentDoorway,
} from './comms-channel-agent.js'
import { connectionAllowsComments, RECONNECT_FOR_COMMENTS } from './comms-meta-comment-reach.js'
import { socialPageCommentInstallHooks } from './social-page-comment-install.js'

/*
 * The channel page's doorway to its comment agent
 * (docs/plans/2026-09-28-comms/event-triggers.md §8): the one live `event`
 * trigger on `social.page_comment` for a Facebook Page or Instagram account,
 * chosen, changed and stopped by a person who manages the channel — who
 * could not reach the owner-only Triggers page. The same writer as the
 * responding agent's, so the event's install hooks, the one-live rule and the
 * channel's activity record all apply; what differs is below.
 */

const EVENT = SOCIAL_PAGE_COMMENT_EVENT.name

/** Refused before anything is written, so nobody installs a trigger that can only refuse. */
const commentsRefusal: NonNullable<ChannelAgentDoorway['endpointRefusal']> = async (client, input) => {
  const endpoint = await client.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: { provider: true, metaPageConnection: { select: { grantedScopes: true } } },
  })
  const provider = endpoint?.provider
  const allowed = endpoint?.metaPageConnection && (provider === 'facebook' || provider === 'instagram')
    && connectionAllowsComments(endpoint.metaPageConnection, provider)
  return allowed ? null : new ClientsAgentError('RECONNECT_FOR_COMMENTS', RECONNECT_FOR_COMMENTS)
}

const COMMENTS: ChannelAgentDoorway = {
  event: EVENT,
  hooks: socialPageCommentInstallHooks,
  triggerName: (label) => `Comments: ${label}`,
  // A public voice is never swapped in passing: the one answering is stopped first.
  replacesAnother: false,
  alreadyAnswers: (name) => `${name} already answers this channel's comments`,
  endpointRefusal: commentsRefusal,
  activityDetail: { event: EVENT },
}

/** The channel's comment agent, with its trigger's state. */
export const readClientsCommentAgent = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; viewer: AuthorizedActionContext },
): Promise<ClientsCommentAgentRecord> => ({ agent: (await readChannelAgent(prisma, COMMENTS, input)).agent })

/**
 * Put an agent on the channel's public comments, or change its mode or
 * instructions, or turn it back on. Refused while another agent answers
 * them, and on a connection without the comment permissions.
 */
export const setClientsCommentAgent = (prisma: PrismaClient, input: ChannelAgentChoice): Promise<ClientsCommentAgent> =>
  setChannelAgent(prisma, COMMENTS, input)

/** Stop the channel's comment agent: its live trigger is paused. Idempotent. */
export const stopClientsCommentAgent = (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; actor: { userId: string } },
): Promise<{ stopped: boolean }> => stopChannelAgent(prisma, COMMENTS, input)

/** Agents the viewer may see that could answer the channel's comments: none without the comment permissions. */
export const listClientsCommentAgentCandidates = (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; viewerUserId: string },
): Promise<CommsEndpointAgentCandidates> => listChannelAgentCandidates(prisma, COMMENTS, input)
