import { resolveOriginalReaderEntitlements } from './original-reader-authority.js'
import { Prisma, type ChannelSystemType, type ChannelVisibility, type PrismaClient, type Thread } from '@prisma/client'
import {
  commsActivityChannelWhere,
  resolveCommsActivityRoomAccess,
  canReadAgentMailbox,
} from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { buildAccessibleChannelWhere, buildViewerThreadWhere, resolveReadableMailboxIds } from '@nessie/team-admin'
import { channelInTeamWhere, isTeamGuest, NO_SELECTED_TEAM_ID } from '@nessie/db'
import { canReadDashboardConversation } from '@nessie/dashboard'
import { requestAdmissionFactsOf } from './request-admission-cache.js'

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isRealPrismaClient = (prisma: PrismaClient): boolean =>
  typeof (prisma as { $executeRawUnsafe?: unknown }).$executeRawUnsafe === 'function'

type OrdinaryThreadSqlRow = {
  id: string
  channelId: string
  title: string | null
  agentId: string | null
  startedByUserId: string | null
  metadata: Prisma.JsonValue
  workKind: string | null
  createdAt: Date
  updatedAt: Date
  dashboardId: string | null
  organizationId: string
  projectId: string | null
  channelType: 'dm' | 'standard'
  channelVisibility: ChannelVisibility
  systemChannelType: ChannelSystemType | null
  channelDeletedAt: Date | null
  projectTeamId: string | null
  projectAnchorInTeam: boolean
  isMember: boolean
  isProjectMember: boolean
  hasEmailConversation: boolean
}

const findOrdinaryThreadByPk = async (
  prisma: PrismaClient,
  threadId: string,
  reader: ThreadReader,
): Promise<{
  handled: boolean
  thread: (Thread & { channel: CandidateRoom; emailConversation: { mailboxId: string } | null }) | null
}> => {
  if (!UUID_RE.test(threadId) || !UUID_RE.test(reader.userId)) {
    return { handled: true, thread: null }
  }
  const effectiveTeamId = reader.teamId || NO_SELECTED_TEAM_ID
  const rows = await prisma.$queryRaw<OrdinaryThreadSqlRow[]>(Prisma.sql`
    SELECT
      t.id, t.channel_id AS "channelId", t.title, t.agent_id AS "agentId",
      t.started_by_user_id AS "startedByUserId", t.metadata, t.work_kind AS "workKind",
      t.created_at AS "createdAt", t.updated_at AS "updatedAt",
      c.dashboard_id AS "dashboardId", c.organization_id AS "organizationId",
      c.project_id AS "projectId", c.type::text AS "channelType",
      c.visibility::text AS "channelVisibility", c.system_channel_type::text AS "systemChannelType",
      c.deleted_at AS "channelDeletedAt",
      p.team_id AS "projectTeamId",
      EXISTS (SELECT 1 FROM teams tm WHERE tm.project_id = p.id AND tm.id = ${effectiveTeamId}::uuid) AS "projectAnchorInTeam",
      EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ${reader.userId}::uuid) AS "isMember",
      EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ${reader.userId}::uuid) AS "isProjectMember",
      EXISTS (SELECT 1 FROM email_conversations ec WHERE ec.thread_id = t.id) AS "hasEmailConversation"
    FROM threads t
    JOIN channels c ON c.id = t.channel_id
    LEFT JOIN projects p ON p.id = c.project_id
    WHERE t.id = ${threadId}::uuid
  `)
  const row = rows[0]
  if (!row) return { handled: true, thread: null }
  if (row.organizationId !== reader.organizationId || row.channelDeletedAt !== null) {
    return { handled: true, thread: null }
  }
  // Integrated/email rooms keep the existing full live-authority resolution path.
  if (
    row.dashboardId !== null
    || row.systemChannelType === 'client_channel'
    || row.systemChannelType === 'agent_email'
    || row.hasEmailConversation
  ) {
    return { handled: false, thread: null }
  }
  const projectInTeam = Boolean(
    row.projectId && (row.projectTeamId === effectiveTeamId || (row.projectTeamId === null && row.projectAnchorInTeam)),
  )
  if (!projectInTeam) return { handled: true, thread: null }

  const isPublicStandard = row.channelType === 'standard'
    && row.systemChannelType === null
    && row.channelVisibility === 'public'
  if (!row.isMember && !isPublicStandard) return { handled: true, thread: null }

  // Guest check: a DM member or project member already satisfies `channelInTeamWhere`.
  // Otherwise, check live guest status (reusing request admission when available).
  const satisfiedEvenForGuest = row.isProjectMember || (row.channelType === 'dm' && row.isMember)
  if (!satisfiedEvenForGuest) {
    const admitted = requestAdmissionFactsOf(reader.sourceActor)
    const guest = admitted && admitted.teamId === effectiveTeamId && admitted.userId === reader.userId
      ? admitted.isGuest
      : await isTeamGuest(prisma, { teamId: effectiveTeamId, userId: reader.userId })
    if (guest) return { handled: true, thread: null }
  }
  return {
    handled: true,
    thread: {
      id: row.id,
      channelId: row.channelId,
      title: row.title,
      agentId: row.agentId,
      startedByUserId: row.startedByUserId,
      metadata: row.metadata,
      workKind: row.workKind,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      channel: {
        id: row.channelId,
        dashboardId: row.dashboardId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        type: row.channelType,
        visibility: row.channelVisibility,
        systemChannelType: row.systemChannelType,
        agentMailbox: null,
      },
      emailConversation: null,
    },
  }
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
  if (isRealPrismaClient(prisma)) {
    const fast = await findOrdinaryThreadByPk(prisma, threadId, reader)
    if (fast.handled) return fast.thread
  }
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
