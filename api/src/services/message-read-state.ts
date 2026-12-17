import { resolveOriginalReaderEntitlements } from './original-reader-authority.js'
import { Prisma } from '@prisma/client'
import type { ChannelSystemType, PrismaClient, Thread } from '@prisma/client'
import {
  partitionByDisclosure,
  resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages,
  viewerSatisfiesBasis,
  commsActivityChannelWhere,
  resolveCommsActivityRoomAccess,
  canReadAgentMailbox,
} from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { buildAccessibleChannelWhere, buildViewerThreadWhere, resolveReadableMailboxIds } from '@nessie/team-admin'
import { channelInTeamWhere, splitTeamScope, type GuestReach, type TeamScope } from '@nessie/db'
import { canReadDashboardConversation } from '@nessie/dashboard'

/**
 * Which thread a person may open, and how far they have read in it.
 *
 * Both halves answer the same question from the reader's side — reachability
 * and position — and both are pure reads with no message row of their own,
 * which is why they sit apart from the feed's shape (`message-read-model.ts`)
 * and from editing (`message-edit.ts`).
 */

/**
 * How far back a read acknowledgement looks for the newest readable reply.
 * Only the newest one moves the cursor, so this is a bound on the search, not
 * on the conversation.
 */
const READ_CURSOR_CANDIDATE_LIMIT = 200

/** Who is opening a thread, as a route resolves them from its request. */
export type ThreadReader = {
  organizationId: string
  sourceActor?: AuthorizedActionContext
  /** The selected team: a thread of another team's room is not found. */
  teamId: string
  /**
   * A project guest's projects (docs/plans/2026-12-17-project-guests): only
   * ordinary rooms filed under them, never a mail, Clients or dashboard room.
   */
  reach?: GuestReach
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
  commsActivityChannelWhere({ organizationId: reader.organizationId, teamId: reader.teamId }),
  { dashboardId: { not: null }, organizationId: reader.organizationId, deletedAt: null },
  // The live mailbox check also admits UOA readers without local membership rows.
  {
    organizationId: reader.organizationId, deletedAt: null, ...channelInTeamWhere(reader.teamId),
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
): Prisma.ThreadWhereInput => reader.reach
  ? buildViewerThreadWhere(reader.userId, reader.organizationId, reader.teamId, [], reader.reach)
  : { OR: [
    buildViewerThreadWhere(reader.userId, reader.organizationId, reader.teamId, readableMailboxIds),
    ...integratedRoomWhere(reader).map((channel) => ({ channel })),
  ] }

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

export const findThreadForUser = async (
  prisma: PrismaClient,
  threadId: string,
  userId: string,
  organizationId: string,
  /**
   * The selected team, or the caller's reach (`reachOf(tenant)`): a thread of
   * another team's room, or for a guest of a room outside their projects, is
   * not found.
   */
  scope: TeamScope,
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
  const { teamId, reach } = splitTeamScope(scope)
  const reader: ThreadReader = { organizationId, sourceActor, teamId, uoaIdentity, userId, ...(reach ? { reach } : {}) }
  // A guest reads no mailbox (`candidateThreadWhere`).
  const readableMailboxIds = reach ? [] : await resolveReadableMailboxIds(prisma, { organizationId, teamId, userId })
  const thread = await prisma.thread.findFirst({
    where: { id: threadId, ...candidateThreadWhere(reader, readableMailboxIds) },
    include: {
      channel: { select: candidateRoomSelect },
      emailConversation: { select: { mailboxId: true } },
    },
  })
  if (!thread) return null
  if (!(await canReadClientRoom(prisma, thread.channel, reader))) return null
  const mailboxId = threadMailboxId(thread, thread.channel)
  if (mailboxId && !(await canReadMailbox(prisma, mailboxId, reader))) return null
  if (!(await canReadDashboardRoom(prisma, thread.channel, reader))) return null
  return thread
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
  const readableMailboxIds = reader.reach ? [] : await resolveReadableMailboxIds(prisma, {
    organizationId: reader.organizationId, teamId: reader.teamId, userId: reader.userId,
  })
  const accessible = buildAccessibleChannelWhere({ organizationId: reader.organizationId, teamId: reader.teamId,
    userId: reader.userId, readableMailboxIds, ...(reader.reach ? { reach: reader.reach } : {}) })
  const channel = await prisma.channel.findFirst({
    where: {
      id: channelId,
      OR: reader.reach ? [accessible] : [accessible, ...integratedRoomWhere(reader)],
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

export const markThreadRead = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    /** The reader's selected team; a basis is judged inside it. */
    teamId?: string | null
    uoaIdentity?: UoaSessionIdentity
    rootMessageId?: string
    preserveUnreadMarks?: true
    unread?: true
    lastReadMessageId?: string
    /**
     * The request that is reading. The feed and the Threads inbox judge a
     * reply's disclosure with it, so the acknowledgement must too: without it
     * a reply they had just shown could be refused here and stay unread.
     */
    sourceActor?: AuthorizedActionContext
    threadId: string
    userId: string
  },
): Promise<boolean> => {
  if (input.unread && (!input.rootMessageId || !input.lastReadMessageId)) return false
  // The original per-container cursor remains a safe baseline while existing
  // installs migrate. New acknowledgements always write the precise root
  // cursor instead, so opening reply A cannot make reply B look read.
  const legacyReadState = await prisma.threadReadState.findUnique({
    where: {
      threadId_userId: {
        threadId: input.threadId,
        userId: input.userId,
      },
    },
    select: { lastReadAt: true },
  })

  if (input.rootMessageId) {
    const root = await prisma.message.findFirst({
      where: {
        id: input.rootMessageId,
        rootMessageId: null,
        threadId: input.threadId,
        role: { not: 'system' },
      },
      select: {
        agentId: true,
        basisScopes: { select: { scopeId: true, scopeType: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
        createdAt: true,
        id: true,
      },
    })
    if (!root) return false

    // A stale or deep-linked panel can still name a root whose disclosure
    // basis the caller cannot read. Never let that placeholder advance a
    // durable cursor: it would turn a future grant into an already-read reply.
    const candidates = input.lastReadMessageId
      ? await prisma.message.findMany({
        where: {
          id: input.lastReadMessageId,
          threadId: input.threadId,
          deletedAt: null,
          role: { not: 'system' },
          OR: [{ id: input.rootMessageId }, { rootMessageId: input.rootMessageId }],
        },
        select: {
          agentId: true,
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          createdAt: true,
          id: true,
        },
      })
      : await prisma.message.findMany({
        where: {
          threadId: input.threadId,
          deletedAt: null,
          role: { not: 'system' },
          OR: [{ id: input.rootMessageId }, { rootMessageId: input.rootMessageId }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        // Only the newest readable reply moves the cursor, so the whole
        // conversation never needs loading. Bounded rather than unbounded: a
        // reply panel with thousands of replies used to select every one of
        // them on every read acknowledgement. If the newest page is entirely
        // withheld the cursor stays at the root, which under-marks rather than
        // over-marks — the safe direction for a read receipt.
        take: READ_CURSOR_CANDIDATE_LIMIT,
        select: {
          agentId: true,
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          createdAt: true,
          id: true,
        },
      })
    if (input.lastReadMessageId && candidates.length === 0) return false

    const disclosureMayApply = root.basisScopes.length > 0
      || candidates.some((message) => message.basisScopes.length > 0)
    const viewer = disclosureMayApply
      ? await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
        requiredScopes: [root, ...candidates].flatMap((message) => message.basisScopes),
        sourceActor: input.sourceActor,
        teamId: input.teamId ?? null,
        uoaIdentity: input.uoaIdentity,
      })
      : null
    // Grants for every candidate the predicate would withhold, resolved once
    // for the whole set rather than per row inside the readability check.
    const withheld = viewer
      ? [...new Map([root, ...candidates].map((message) => [message.id, message])).values()]
        .filter((message) =>
          message.basisScopes.length > 0
          && partitionByDisclosure([message], viewer).withheld.length > 0)
      : []
    const channelId = withheld.length > 0
      ? (await prisma.thread.findUnique({
        where: { id: input.threadId },
        select: { channelId: true },
      }))?.channelId ?? null
      : null
    const grantsByMessage = channelId && viewer?.kind === 'user'
      ? await resolveGrantedScopeKeysForMessages(prisma, {
        channelId,
        messages: withheld.map((message) => ({
          agentId: message.agentId,
          basis: message.basisScopes,
          disclosureSources: message.disclosureSources,
          messageId: message.id,
        })),
        organizationId: input.organizationId,
        sourceActor: input.sourceActor,
        viewerChannelIds: viewer.scopes
          .filter((scope) => scope.scopeType === 'channel')
          .map((scope) => scope.scopeId),
        viewerUserId: input.userId,
      })
      : new Map<string, Set<string>>()
    const canRead = (message: {
      basisScopes: Array<{ scopeId: string; scopeType: string }>
      id: string
    }): boolean => {
      if (!viewer || message.basisScopes.length === 0) return true
      if (partitionByDisclosure([message], viewer).withheld.length === 0) return true
      return viewerSatisfiesBasis(
        message.basisScopes,
        viewer,
        grantsByMessage.get(message.id) ?? new Set<string>(),
      )
    }
    if (!canRead(root)) return false

    const latestMessage = input.lastReadMessageId
      ? candidates[0]
      : candidates.find((message) => message.id !== root.id && canRead(message))
    if (input.lastReadMessageId && latestMessage && !canRead(latestMessage)) return false

    if (input.unread && latestMessage) {
      // The membership owns this personal override. Leaving and rejoining
      // starts clean, even for a message the person explicitly marked.
      const rows = await prisma.$queryRaw<Array<{ message_id: string }>>(Prisma.sql`
        INSERT INTO message_unread_marks (member_id, message_id)
        SELECT cm.id, m.id FROM messages m
        JOIN threads t ON t.id = m.thread_id
        JOIN channel_members cm ON cm.channel_id = t.channel_id AND cm.user_id = ${input.userId}::uuid
        WHERE m.id = ${latestMessage.id}::uuid AND m.deleted_at IS NULL
        ON CONFLICT (member_id, message_id) DO UPDATE SET message_id = EXCLUDED.message_id
        RETURNING message_id
      `)
      return rows.length > 0
    }

    // Message dates are UTC timestamps without time zone. Convert Prisma's
    // timestamptz parameters explicitly on databases with a local time zone.
    const acknowledged = latestMessage ?? root
    const cursorCandidates = [
      latestMessage
        ? { at: latestMessage.createdAt, id: latestMessage.id }
        : { at: root.createdAt, id: root.id },
      ...(legacyReadState ? [{ at: legacyReadState.lastReadAt, id: '' }] : []),
    ]
    const cursor = cursorCandidates.reduce((latest, candidate) =>
      candidate.at > latest.at || (candidate.at.getTime() === latest.at.getTime() && candidate.id > latest.id)
        ? candidate
        : latest,
    )

    // A read acknowledgement can arrive late from another tab or device. The
    // database, rather than timing in the browser, owns the monotonic cursor:
    // conflicting writes keep the lexicographically greatest (time, message)
    // pair, including Postgres timestamp(3) ties. Reading a reply advances a
    // root-only cursor even when the root's UUID sorts after that reply.
    await prisma.$executeRaw(Prisma.sql`
      WITH clear_marks AS (
        DELETE FROM message_unread_marks mark USING channel_members cm, messages m
        WHERE NOT ${input.preserveUnreadMarks === true} AND cm.id = mark.member_id
          AND cm.user_id = ${input.userId}::uuid AND m.id = mark.message_id
          AND (m.id = ${root.id}::uuid OR (
            m.root_message_id = ${root.id}::uuid AND ${acknowledged.id}::uuid <> ${root.id}::uuid
            AND (m.created_at, m.id) <=
              ((${acknowledged.createdAt}::timestamptz AT TIME ZONE 'UTC'), ${acknowledged.id}::uuid)
          ))
      )
      INSERT INTO "message_conversation_read_states" (
        "id", "root_message_id", "user_id", "last_read_at", "last_read_message_id", "created_at", "updated_at"
      ) VALUES (
        gen_random_uuid(),
        ${input.rootMessageId}::uuid,
        ${input.userId}::uuid,
        (${cursor.at}::timestamptz AT TIME ZONE 'UTC'),
        ${cursor.id || null}::uuid,
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("root_message_id", "user_id") DO UPDATE
      SET
        "last_read_at" = CASE
          WHEN EXCLUDED."last_read_at" > "message_conversation_read_states"."last_read_at"
            OR (
              EXCLUDED."last_read_at" = "message_conversation_read_states"."last_read_at"
              AND EXCLUDED."last_read_message_id" IS DISTINCT FROM ${input.rootMessageId}::uuid
              AND (
                "message_conversation_read_states"."last_read_message_id" = ${input.rootMessageId}::uuid
                OR COALESCE(EXCLUDED."last_read_message_id"::text, '')
                  > COALESCE("message_conversation_read_states"."last_read_message_id"::text, '')
              )
            )
          THEN EXCLUDED."last_read_at"
          ELSE "message_conversation_read_states"."last_read_at"
        END,
        "last_read_message_id" = CASE
          WHEN EXCLUDED."last_read_at" > "message_conversation_read_states"."last_read_at"
            OR (
              EXCLUDED."last_read_at" = "message_conversation_read_states"."last_read_at"
              AND EXCLUDED."last_read_message_id" IS DISTINCT FROM ${input.rootMessageId}::uuid
              AND (
                "message_conversation_read_states"."last_read_message_id" = ${input.rootMessageId}::uuid
                OR COALESCE(EXCLUDED."last_read_message_id"::text, '')
                  > COALESCE("message_conversation_read_states"."last_read_message_id"::text, '')
              )
            )
          THEN EXCLUDED."last_read_message_id"
          ELSE "message_conversation_read_states"."last_read_message_id"
        END,
        "updated_at" = CURRENT_TIMESTAMP
    `)
    return true
  }

  // The main feed shows roots but not their replies. Advance every visible
  // root only to its own creation time (or the old safe baseline), leaving
  // replies unread until their exact panel is opened.
  const baseline = Prisma.sql`(${legacyReadState?.lastReadAt ?? new Date(0)}::timestamptz AT TIME ZONE 'UTC')`
  await prisma.$executeRaw(Prisma.sql`
    WITH clear_marks AS (
      DELETE FROM message_unread_marks mark USING channel_members cm, messages m
      WHERE NOT ${input.preserveUnreadMarks === true} AND cm.id = mark.member_id
          AND cm.user_id = ${input.userId}::uuid AND m.id = mark.message_id
        AND m.thread_id = ${input.threadId}::uuid AND m.root_message_id IS NULL
    )
    INSERT INTO "message_conversation_read_states" (
      "id", "root_message_id", "user_id", "last_read_at", "last_read_message_id", "created_at", "updated_at"
    )
    SELECT
      gen_random_uuid(),
      m.id,
      ${input.userId}::uuid,
      GREATEST(m.created_at, ${baseline}),
      CASE WHEN m.created_at > ${baseline} THEN m.id ELSE NULL END,
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    FROM "messages" m
    WHERE m.thread_id = ${input.threadId}::uuid
      AND m.root_message_id IS NULL
    ON CONFLICT ("root_message_id", "user_id") DO UPDATE
      SET "last_read_message_id" = CASE
        WHEN EXCLUDED."last_read_at" > "message_conversation_read_states"."last_read_at"
          OR (
            EXCLUDED."last_read_at" = "message_conversation_read_states"."last_read_at"
            AND "message_conversation_read_states"."last_read_message_id" IS NULL
          )
        THEN EXCLUDED."last_read_message_id"
        ELSE "message_conversation_read_states"."last_read_message_id"
      END,
      "last_read_at" = GREATEST(
        "message_conversation_read_states"."last_read_at",
        EXCLUDED."last_read_at"
      ),
      "updated_at" = CURRENT_TIMESTAMP
  `)
  return true
}
