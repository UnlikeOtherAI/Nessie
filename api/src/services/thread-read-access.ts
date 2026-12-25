import { resolveOriginalReaderEntitlements } from './original-reader-authority.js'
import type { Prisma, ChannelSystemType, PrismaClient, Thread } from '@prisma/client'
import {
  commsActivityChannelWhere,
  resolveCommsActivityRoomAccess,
  canReadAgentMailbox,
} from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { buildAccessibleChannelWhere, buildViewerThreadWhere, resolveReadableMailboxIds } from '@nessie/team-admin'
import { channelInTeamWhere } from '@nessie/db'
import { canReadDashboardConversation } from '@nessie/dashboard'

/** Who is opening a thread, as a route resolves them from its request. */
export type ThreadReader = {
  organizationId: string
  sourceActor?: AuthorizedActionContext
  /** The selected team: a thread of another team's room is not found. */
  teamId: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

const candidateRoomSelect = {
  id: true,
  dashboardId: true,
  organizationId: true,
  projectId: true,
  type: true,
  visibility: true,
  systemChannelType: true,
  agentMailbox: { select: { id: true } },
} satisfies Prisma.ChannelSelect

type CandidateRoom = Prisma.ChannelGetPayload<{ select: typeof candidateRoomSelect }>

/**
 * Rooms opened through their owning resource rather than by membership: a
 * Clients activity room, a dashboard's conversation, an agent's mail room.
 * They are candidates only; each resource's live authority is asked after.
 */
const integratedRoomWhere = (reader: ThreadReader): Prisma.ChannelWhereInput[] => [
  commsActivityChannelWhere(reader),
  { dashboardId: { not: null }, organizationId: reader.organizationId, deletedAt: null },
  // The live mailbox check also admits UOA readers without local membership rows.
  {
    organizationId: reader.organizationId, deletedAt: null, ...channelInTeamWhere(reader.teamId, reader.userId),
    systemChannelType: 'agent_email', agentMailbox: { isNot: null },
  },
]

// The predicate itself lives in `@nessie/team-admin` now that the agent
// conversation list, the start door and the `conversation_reference` tool
// all have to answer "may this person open this thread" the same way.
// Integrated surfaces add candidates, then ask their owning resource's
// live authority; a stale channel membership cannot admit them.
const candidateThreadWhere = (
  reader: ThreadReader,
  readableMailboxIds?: readonly string[],
): Prisma.ThreadWhereInput => ({
  OR: [
    buildViewerThreadWhere(reader.userId, reader.organizationId, reader.teamId, readableMailboxIds),
    ...integratedRoomWhere(reader).map((channel) => ({ channel })),
  ],
})

const canReadClientRoom = async (
  prisma: PrismaClient,
  channel: CandidateRoom,
  reader: ThreadReader,
): Promise<boolean> => channel.systemChannelType !== 'client_channel'
  || Boolean(await resolveCommsActivityRoomAccess(prisma, {
    channelId: channel.id, organizationId: reader.organizationId, teamId: reader.teamId,
    userId: reader.userId, uoaIdentity: reader.uoaIdentity,
  }, (_db, scope) => resolveOriginalReaderEntitlements(prisma, { ...scope, teamId: reader.teamId },
    reader.sourceActor)))

const canReadDashboardRoom = async (
  prisma: PrismaClient,
  channel: CandidateRoom,
  reader: ThreadReader,
): Promise<boolean> => !channel.dashboardId || await canReadDashboardConversation(prisma, {
  dashboardId: channel.dashboardId, userId: reader.userId, organizationId: reader.organizationId,
  teamId: reader.teamId, sourceActor: reader.sourceActor,
})

/** The mailbox a thread is read with: its own mail conversation's, else its mail room's. */
const threadMailboxId = (
  thread: { emailConversation: { mailboxId: string } | null },
  channel: CandidateRoom,
): string | null => thread.emailConversation?.mailboxId
  ?? (channel.systemChannelType === 'agent_email' ? channel.agentMailbox?.id ?? null : null)

const canReadMailbox = (prisma: PrismaClient, mailboxId: string, reader: ThreadReader): Promise<boolean> =>
  canReadAgentMailbox(prisma, {
    mailboxId, organizationId: reader.organizationId, teamId: reader.teamId,
    userId: reader.userId, uoaIdentity: reader.uoaIdentity,
  }, { actorContext: reader.sourceActor })

type CandidateThread = { channel: CandidateRoom; emailConversation: { mailboxId: string } | null }
const resources = {
  channel: { select: candidateRoomSelect },
  emailConversation: { select: { mailboxId: true } },
} satisfies Prisma.ThreadInclude

/** One request can open several activity threads from the same mailbox or room.
 * Ask each resource for this reader's live authority once, within the request.
 */
const threadAccess = (prisma: PrismaClient, reader: ThreadReader) => {
  const rooms = new Map<string, Promise<boolean>>()
  const mailboxes = new Map<string, Promise<boolean>>()
  const checkRoom = async (channel: CandidateRoom) =>
    await canReadClientRoom(prisma, channel, reader) && canReadDashboardRoom(prisma, channel, reader)
  return async (thread: CandidateThread) => {
    const channel = thread.channel
    const room = rooms.get(channel.id) ?? checkRoom(channel)
    rooms.set(channel.id, room)
    if (!await room) return false
    const mailboxId = threadMailboxId(thread, channel)
    if (!mailboxId) return true
    const access = mailboxes.get(mailboxId) ?? canReadMailbox(prisma, mailboxId, reader)
    mailboxes.set(mailboxId, access)
    return access
  }
}

export const readableThreadIds = async (
  prisma: PrismaClient, reader: ThreadReader, ids: string[],
): Promise<string[]> => {
  if (!ids.length) return []
  const readableMailboxIds = await resolveReadableMailboxIds(prisma, {
    organizationId: reader.organizationId, teamId: reader.teamId, userId: reader.userId,
  })
  const threads = await prisma.thread.findMany({
    where: { id: { in: ids }, ...candidateThreadWhere(reader, readableMailboxIds) },
    select: { id: true, ...resources },
  })
  const mayRead = threadAccess(prisma, reader)
  const access = await Promise.all(threads.map(mayRead))
  return threads.flatMap((thread, index) => access[index] ? [thread.id] : [])
}

export const findThreadForUser = async (
  prisma: PrismaClient,
  threadId: string,
  userId: string,
  organizationId: string,
  /** The selected team: a thread of another team's room is not found. */
  teamId: string,
  uoaIdentity?: UoaSessionIdentity,
  _uoaTeamRoles?: Record<string, string>,
  sourceActor?: AuthorizedActionContext,
): Promise<
  (Thread & {
    channel: {
      id: string
      organizationId: string
      projectId: string | null
      type: 'dm' | 'standard'
      visibility: string
      systemChannelType: ChannelSystemType | null
    }
  }) | null
> => {
  const reader: ThreadReader = { organizationId, sourceActor, teamId, uoaIdentity, userId }
  const readableMailboxIds = await resolveReadableMailboxIds(prisma, { organizationId, teamId, userId })
  const thread = await prisma.thread.findFirst({
    where: { id: threadId, ...candidateThreadWhere(reader, readableMailboxIds) },
    include: resources,
  })
  return thread && await threadAccess(prisma, reader)(thread) ? thread : null
}

/**
 * Every thread of one room that this person may open: `findThreadForUser`'s
 * question asked of the whole room, from the same candidates and the same live
 * checks. Null when the room itself is not theirs to open, which is not the
 * same as a room that holds no thread yet.
 */
export const listReadableChannelThreadIds = async (
  prisma: PrismaClient,
  channelId: string,
  reader: ThreadReader,
): Promise<string[] | null> => {
  const readableMailboxIds = await resolveReadableMailboxIds(prisma, {
    organizationId: reader.organizationId, teamId: reader.teamId, userId: reader.userId,
  })
  const channel = await prisma.channel.findFirst({
    where: {
      id: channelId,
      OR: [
        buildAccessibleChannelWhere({
          organizationId: reader.organizationId, teamId: reader.teamId, userId: reader.userId, readableMailboxIds,
        }),
        ...integratedRoomWhere(reader),
      ],
    },
    select: candidateRoomSelect,
  })
  if (!channel) return null
  if (!(await canReadClientRoom(prisma, channel, reader))) return null
  if (!(await canReadDashboardRoom(prisma, channel, reader))) return null
  // A room's threads share at most a few mailboxes; each is asked once. A
  // mail room is read with its own mailbox, so a refusal there is the room's.
  const mailboxes = new Map<string, Promise<boolean>>()
  const roomMailboxId = threadMailboxId({ emailConversation: null }, channel)
  if (roomMailboxId) {
    mailboxes.set(roomMailboxId, canReadMailbox(prisma, roomMailboxId, reader))
    if (!(await mailboxes.get(roomMailboxId))) return null
  }
  const threads = await prisma.thread.findMany({
    where: { channelId, ...candidateThreadWhere(reader) },
    select: { id: true, emailConversation: { select: { mailboxId: true } } },
  })
  const readable: string[] = []
  for (const thread of threads) {
    const mailboxId = threadMailboxId(thread, channel)
    if (mailboxId) {
      const answer = mailboxes.get(mailboxId) ?? canReadMailbox(prisma, mailboxId, reader)
      mailboxes.set(mailboxId, answer)
      if (!(await answer)) continue
    }
    readable.push(thread.id)
  }
  return readable
}
