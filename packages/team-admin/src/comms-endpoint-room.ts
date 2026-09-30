import type { Prisma } from '@prisma/client'
import { CONVERSATION_TITLE_MAX_CHARS } from '@nessie/schemas'
import { ensureSharedChannelRootInTransaction } from './channel-create.js'

/*
 * A Clients channel's agent activity room and its threads
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §3). An agent's run needs
 * a thread, and staff need somewhere to read what the agent did and answer its
 * approval cards, so each channel with an agent gets one room, exactly as a
 * hosted mailbox does: a system channel in the endpoint's own team, reached
 * through `CommsEndpoint.roomChannelId` and never through a directory. Every
 * writer here runs under the endpoint's advisory lock, which the access writer
 * and the wake both hold, so a room is created once.
 */

type Tx = Prisma.TransactionClient

const ROOM_DESCRIPTION = 'What agents did on this channel, and their approval requests. '
  + 'The conversations themselves are in Clients.'

export type CommsRoomEndpoint = {
  id: string
  organizationId: string
  teamId: string
  label: string
  roomChannelId: string | null
}

export type CommsEndpointRoom = { id: string; projectId: string; teamId: string }

/** Every standard channel needs a slug; the label reads well and the id keeps it unique. */
const roomSlug = (endpoint: { id: string; label: string }): string => {
  const readable = endpoint.label.normalize('NFKD').replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40)
  return ['clients', readable, endpoint.id].filter(Boolean).join('-')
}

/**
 * The endpoint's room: the one it already has, or a new one — a public
 * standard `client_channel` in the endpoint's team and that team's project,
 * with its own General thread, as `createAgentMailbox` makes its room. The
 * caller holds the endpoint's advisory lock.
 */
export const ensureCommsEndpointRoom = async (
  tx: Tx,
  endpoint: CommsRoomEndpoint,
): Promise<CommsEndpointRoom> => {
  if (endpoint.roomChannelId) {
    const existing = await tx.channel.findFirst({
      where: { id: endpoint.roomChannelId, organizationId: endpoint.organizationId,
        teamId: endpoint.teamId, deletedAt: null },
      select: { id: true, projectId: true, teamId: true },
    })
    if (existing) return existing
  }
  const root = await ensureSharedChannelRootInTransaction(tx, endpoint.organizationId)
  if (root.teamId !== endpoint.teamId) throw new Error('A Clients room must retain the endpoint’s original Team.')
  const room = await tx.channel.create({
    data: {
      description: ROOM_DESCRIPTION,
      label: `${endpoint.label} · agent activity`,
      organizationId: endpoint.organizationId,
      projectId: root.projectId,
      slug: roomSlug(endpoint),
      systemChannelType: 'client_channel',
      teamId: endpoint.teamId,
      type: 'standard',
      // Team agents only, so the room matches the agents' own reach; being a
      // system channel keeps it out of every directory all the same.
      visibility: 'public',
    },
    select: { id: true, projectId: true, teamId: true },
  })
  // The room's own thread: `agentId` stays null so `ensureDefaultThread`
  // resolves it as General, never a conversation an agent works in.
  await tx.thread.create({ data: { agentId: null, channelId: room.id, title: 'Agent activity' } })
  await tx.commsEndpoint.update({ where: { id: endpoint.id }, data: { roomChannelId: room.id } })
  return room
}

/** One binding per agent with access; adding it twice is a no-op. */
export const bindCommsRoomAgent = async (tx: Tx, input: { channelId: string; agentId: string }): Promise<void> => {
  const existing = await tx.agentBinding.findFirst({
    where: { agentId: input.agentId, channelId: input.channelId, principalUserId: null },
    select: { id: true },
  })
  if (!existing) await tx.agentBinding.create({ data: { agentId: input.agentId, channelId: input.channelId } })
}

/**
 * Take agents out of the endpoint's room: the given ones, or every agent when
 * none is named. The access row goes in the same transaction, by its writer.
 */
export const unbindCommsRoomAgents = async (
  tx: Tx,
  input: { roomChannelId: string | null; agentIds?: readonly string[] },
): Promise<void> => {
  if (!input.roomChannelId) return
  await tx.agentBinding.deleteMany({
    where: {
      channelId: input.roomChannelId,
      ...(input.agentIds ? { agentId: { in: [...input.agentIds] } } : {}),
    },
  })
}

const threadTitle = (customer: string): string => customer.length <= CONVERSATION_TITLE_MAX_CHARS
  ? customer
  : `${customer.slice(0, CONVERSATION_TITLE_MAX_CHARS - 1).trimEnd()}…`

/**
 * The conversation's thread in its channel's room: the one it has, or a new
 * one with the responder, opened by nobody, titled after the customer and
 * carrying `{ commsConversationId }`. Called by the wake, inside its
 * transaction, under the endpoint's lock.
 */
export const ensureCommsConversationThread = async (
  tx: Tx,
  input: {
    conversation: { id: string; agentThreadId: string | null }
    endpoint: CommsRoomEndpoint
    agentId: string
    customerLabel: string
  },
): Promise<{ threadId: string; room: CommsEndpointRoom }> => {
  const room = await ensureCommsEndpointRoom(tx, input.endpoint)
  if (input.conversation.agentThreadId) {
    const thread = await tx.thread.findFirst({
      where: { id: input.conversation.agentThreadId, channelId: room.id },
      select: { id: true, agentId: true },
    })
    if (thread) {
      // The thread is a conversation with the channel's responder: when the
      // role moved to another agent, a person's message there reaches it.
      if (thread.agentId !== input.agentId) {
        await tx.thread.update({ where: { id: thread.id }, data: { agentId: input.agentId } })
      }
      return { threadId: thread.id, room }
    }
  }
  const thread = await tx.thread.create({
    data: {
      agentId: input.agentId,
      channelId: room.id,
      // Nobody opened it: the platform did, for the customer's conversation.
      startedByUserId: null,
      title: threadTitle(input.customerLabel),
      metadata: { commsConversationId: input.conversation.id },
    },
    select: { id: true },
  })
  await tx.commsConversation.update({
    where: { id: input.conversation.id },
    data: { agentThreadId: thread.id },
  })
  return { threadId: thread.id, room }
}
