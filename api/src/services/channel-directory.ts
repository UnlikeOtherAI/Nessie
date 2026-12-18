import { actorHumanAssuranceResolver, consumeActorHumanAuthority, type UoaAssuranceResolver } from '@nessie/runtime'
import { readCurrentUoaTeamDirectory } from './uoa-directory-refresh.js'
import { pendingRequestWhere } from './channel-access-requests.js'
import type { PrismaClient } from '@prisma/client'
import { canReadDashboardConversation } from '@nessie/dashboard'
import { channelInTeamWhere, type GuestReach } from '@nessie/db'
import { buildLexicalTsQuery, normalizeSearchText, parseExactReferences } from '@nessie/retrieval'
import { resolveCommsActivityRoomAccess } from '@nessie/runtime'
import { searchAdmittedChannels } from './channel-search.js'
import {
  isFullUoaRole,
  isUoaGuestRole,
  parseChannelId,
  parseUserId,
  type AuthorizedActionContext,
  type ChannelDirectoryEntry,
  type ProjectDirectoryMember,
} from '@nessie/schemas'
import {
  channelTeamInclude,
  ensureDefaultThread,
  listTeamMembers,
  loadLastMessageAtByThread,
  loadUnreadCountsByThread,
  withUoaRosterSubjectAssertion,
  TeamMembershipSnapshotError,
  isGroupDm,
  mapChannelRecord,
  UoaRosterIdentityError,
  type LivePersonDisplayResolver,
  type UoaRosterDeps,
} from '@nessie/team-admin'

/**
 * Reading ONE channel, including one the caller is not in.
 *
 * `GET /api/v1/messaging/channels` lists rooms a person participates in or may browse. This
 * answers the different question a direct URL asks: *what may this person see
 * of this room?* — which is how a protected room is reached at all, since it is
 * deliberately absent from the browse list.
 *
 * Three answers, and the first is the one that matters most:
 *
 * - **Nothing.** `null`, which the route turns into `404 channel_not_found`,
 *   never a 403. A 403 confirms the room exists, and for a direct message that
 *   discloses who is talking to whom — a DM's label is built from its
 *   participants. The repo's rule is stated at
 *   `api/src/services/channel-members.ts` (`actorCanSee`) and every refusal
 *   here matches it.
 * - **`limited`.** A protected channel's name and the viewer's request state.
 * - **`full`.** A member's room, or a public channel the viewer can join.
 *
 * A room of another team than the session's selected one is not found at all,
 * for an organisation admin too (docs/standards/team-model.md → "The team is
 * the data boundary").
 *
 * Clients activity and dashboard conversations inherit their owning resource's
 * live audience. Every ordinary-directory arm is gated on a STANDARD,
 * non-system, non-group-DM channel. A direct message and other system surfaces answer
 * `null` to everybody outside them, whatever their organisation role, so
 * neither can surface in a directory, a search result or a lock affordance.
 */

type ChannelDirectoryViewer = {
  uoaAssuranceResolver?: UoaAssuranceResolver
  uoaRosterTransport?: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>
  personDisplays?: LivePersonDisplayResolver
  isOrganizationAdmin: boolean
  organizationId: string
  /** The session's selected team; another team's room answers as missing. */
  teamId: string
  /**
   * A project guest's projects (docs/plans/2026-12-17-project-guests): only an
   * ordinary room of theirs is found, public or one they are in, and never the
   * limited view of a protected one.
   */
  reach?: GuestReach
  userId: string
  actorContext?: AuthorizedActionContext
}

/**
 * Is this a room the visibility model governs at all?
 *
 * The three conditions are one idea — "a channel people were invited into,
 * rather than a conversation or a surface the system owns" — and they are
 * checked together everywhere so no new read can widen one of them by
 * accident. `type` alone is not enough: an `agent_email` surface is stored as
 * `type: 'standard'` and is still nobody's to browse.
 */
export const isDirectoryVisibleChannel = (
  channel: Parameters<typeof isGroupDm>[0],
): boolean =>
  channel.type === 'standard'
  && channel.systemChannelType === null
  && !isGroupDm(channel)

const rosterInclude = {select:{userId:true},orderBy:{createdAt:'asc'}} as const

/** A room a project guest opens: an ordinary one of their projects, public or theirs. */
const isGuestOpenable = (
  channel: Parameters<typeof isDirectoryVisibleChannel>[0] & {
    dashboardId: string | null; visibility: string; members: readonly { userId: string }[]
  },
  userId: string,
): boolean => isDirectoryVisibleChannel(channel) && !channel.dashboardId
  && (channel.visibility === 'public' || channel.members.some(member => member.userId === userId))

const requireBoundRosterAuthority = async (
  prisma: PrismaClient, viewer: ChannelDirectoryViewer,
): Promise<AuthorizedActionContext> => {
  const actor = viewer.actorContext
  if (!actor || actor.actor.actorId !== viewer.userId || actor.tenant.organizationId !== viewer.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== viewer.teamId) {
    throw new TeamMembershipSnapshotError('denied')
  }
  const current = await consumeActorHumanAuthority(prisma, actor)
  if (current.status !== 'allowed') throw new TeamMembershipSnapshotError(
    current.status === 'unavailable' ? 'unavailable' : 'denied')
  if (current.entitlements.kind !== 'uoa' || !current.entitlements.teamIds.includes(viewer.teamId)) {
    throw new TeamMembershipSnapshotError('denied')
  }
  return actor
}

const activeBoundRosterIds = async (
  prisma: PrismaClient, viewer: ChannelDirectoryViewer, userIds: string[], externalOrgId: string,
): Promise<Set<string>> => {
  const actor = await requireBoundRosterAuthority(prisma, viewer)
  const team = await prisma.team.findFirst({ where: { id: viewer.teamId, externalOrgId,
    project: { organizationId: viewer.organizationId } }, select: { externalTeamId: true } })
  if (!team?.externalTeamId || actor.actionContext.uoaIdentity?.organizationId !== externalOrgId
    || actor.actionContext.uoaIdentity.teamId !== team.externalTeamId) throw new TeamMembershipSnapshotError('denied')
  const resolver = actorHumanAssuranceResolver(actor)
  if (!resolver) throw new TeamMembershipSnapshotError('unavailable')
  if (viewer.uoaAssuranceResolver && viewer.uoaAssuranceResolver !== resolver) {
    throw new TeamMembershipSnapshotError('denied')
  }
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, uoaSub: true } })
  if (users.some(user => !user.uoaSub)) throw new TeamMembershipSnapshotError('denied')
  const bySubject = new Map(users.map(user => [user.uoaSub!, user.id]))
  const subjects = [...bySubject.keys()].sort()
  const target = { externalOrgId, externalTeamId: team.externalTeamId }
  const deps = await withUoaRosterSubjectAssertion(target, actor.actionContext.uoaIdentity,
    { ...viewer.uoaRosterTransport, assuranceResolver: resolver })
  const activeIds = new Set<string>()
  for (let index = 0; index < subjects.length; index += 100) {
    const selected = subjects.slice(index, index + 100)
    // A project guest in the room is listed like anyone in it.
    const page = await listTeamMembers(target, { subjectIds: selected, status: 'ACTIVE', limit: 100,
      includeGuests: true }, deps)
    if (page.meta.hasMore) throw new TeamMembershipSnapshotError('unavailable')
    const seen = new Set<string>()
    for (const member of page.items) {
      if (!selected.includes(member.uoaSub) || seen.has(member.uoaSub)) {
        throw new TeamMembershipSnapshotError('unavailable')
      }
      seen.add(member.uoaSub)
      if (member.status !== 'ACTIVE' || member.orgRole === null) continue
      if (!isFullUoaRole(member.orgRole) && !isUoaGuestRole(member.orgRole)) {
        throw new TeamMembershipSnapshotError('unavailable')
      }
      activeIds.add(bySubject.get(member.uoaSub)!)
    }
  }
  // Remote reads cannot publish a result after the original custody has been withdrawn.
  await requireBoundRosterAuthority(prisma, viewer)
  return activeIds
}

const materialiseRoster = async (
  prisma:PrismaClient,viewer:ChannelDirectoryViewer,members:readonly {userId:string}[],
):Promise<ProjectDirectoryMember[]> => {
  if (!members.length) return []
  if (!viewer.personDisplays) throw new UoaRosterIdentityError('The application identity display reader is unavailable.')
  if (viewer.reach) return guestRoster(prisma, viewer, viewer.reach, members)
  const organization = await prisma.organization.findUnique({ where: { id: viewer.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new UoaRosterIdentityError('The selected organisation is unavailable.')
  let activeIds: Set<string>
  if (organization.externalOrgId) {
    activeIds = await activeBoundRosterIds(
      prisma, viewer, members.map(member => member.userId), organization.externalOrgId,
    )
  } else {
    const active = await prisma.user.findMany({ where: { id: { in: members.map(member => member.userId) },
      uoaSub: null, organizationMembers: { some: { organizationId: viewer.organizationId, deactivatedAt: null } },
      teamMembers: { some: { teamId: viewer.teamId } } }, select: { id: true } })
    activeIds = new Set(active.map(user => user.id))
  }
  const currentMembers = members.filter(member => activeIds.has(member.userId))
  if (!currentMembers.length) return []
  const people = await viewer.personDisplays.resolve(prisma,{organizationId:viewer.organizationId,
    teamId:viewer.teamId,userIds:currentMembers.map(member=>member.userId),
    identity:viewer.actorContext?.actionContext.uoaIdentity})
  if (organization.externalOrgId) await requireBoundRosterAuthority(prisma, viewer)
  const byId = new Map(people.map(person=>[person.userId,person]))
  return currentMembers.map(member=>({userId:parseUserId(member.userId),
    displayName:byId.get(member.userId)?.displayName ?? null,
    avatarUrl:byId.get(member.userId)?.avatarUrl ?? null,
    avatarAttachmentId:byId.get(member.userId)?.avatarAttachmentId ?? null}))
}

/**
 * A guest's view of a room's roster: UnlikeOtherAI answers no roster read made
 * as a guest, so the names are read as Nessie for the people already in a
 * room the guest may open, and anyone no longer active is left out.
 */
const guestRoster = async (
  prisma: PrismaClient, viewer: ChannelDirectoryViewer, reach: GuestReach, members: readonly { userId: string }[],
): Promise<ProjectDirectoryMember[]> => {
  const identity = viewer.actorContext?.actionContext.uoaIdentity
  const people = await viewer.personDisplays!.resolve(prisma, { organizationId: viewer.organizationId,
    teamId: reach.teamId, userIds: members.map(member => member.userId), asProduct: true,
    ...(identity ? { identity } : {}) })
  const active = new Map(people.filter(person => (person.lifecycle ?? 'ACTIVE') === 'ACTIVE')
    .map(person => [person.userId, person]))
  return members.flatMap(member => {
    const person = active.get(member.userId)
    return person ? [{ userId: parseUserId(member.userId), displayName: person.displayName ?? null,
      avatarUrl: person.avatarUrl ?? null, avatarAttachmentId: person.avatarAttachmentId ?? null }] : []
  })
}

/**
 * The roster behind `GET /api/v1/messaging/channels/:channelId/members`.
 *
 * It exists because the members popup used to derive who was in a channel from
 * `GET /api/v1/identity/users`, which meant an admin needed the owner-shaped user list to
 * draw it — and that list discloses other people's direct messages
 * (`api/src/services/users.ts`). Asking the channel for its own members answers
 * the question without widening the person directory for anybody.
 *
 * Returns `null` for a caller who may not see the channel, so the route can
 * answer `channel_not_found` rather than distinguishing "no roster for you"
 * from "no such room".
 */
export const readChannelRoster = async (
  prisma: PrismaClient,
  viewer: ChannelDirectoryViewer,
  channelId: string,
): Promise<ProjectDirectoryMember[] | null> => {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId, AND: [channelInTeamWhere(viewer.reach ?? viewer.teamId)] },
    select: {
      deletedAt: true,
      dashboardId: true,
      dmKey: true,
      organizationId: true,
      projectId: true,
      systemChannelType: true,
      type: true,
      visibility: true,
      members: rosterInclude,
    },
  })
  if (!channel || channel.deletedAt || channel.organizationId !== viewer.organizationId) {
    return null
  }
  if (viewer.reach) return isGuestOpenable(channel, viewer.userId)
    ? await materialiseRoster(prisma, viewer, channel.members) : null
  if (channel.systemChannelType === 'client_channel') {
    const access = await resolveCommsActivityRoomAccess(prisma, {
      ...viewer, channelId, uoaIdentity: viewer.actorContext?.actionContext.uoaIdentity,
    })
    return access ? await materialiseRoster(prisma, viewer, channel.members) : null
  }
  if (!channel.projectId) return null
  const viewerIsMember = channel.members.some((member) => member.userId === viewer.userId)
  if (channel.dashboardId && !(await canReadDashboardConversation(prisma, {
    ...viewer, sourceActor: viewer.actorContext, dashboardId: channel.dashboardId,
  }))) return null

  // A member of a direct message reads its roster. Nobody else reaches one —
  // an organisation admin included, because a DM's participants ARE the
  // disclosure, not merely metadata about it.
  if (!isDirectoryVisibleChannel(channel)) {
    return viewerIsMember ? await materialiseRoster(prisma, viewer, channel.members) : null
  }

  if (!viewerIsMember && channel.visibility !== 'public' && !channel.dashboardId) return null
  return await materialiseRoster(prisma, viewer, channel.members)
}

const readTeamLabel = async (prisma: PrismaClient, viewer: ChannelDirectoryViewer,
  team: {name: string | null; externalTeamId: string | null}): Promise<string | null> => {
  const organization = await prisma.organization.findUnique({where:{id:viewer.organizationId},
    select:{externalOrgId:true}})
  if (!organization?.externalOrgId) return team.name
  const hierarchy = await readCurrentUoaTeamDirectory(viewer.actorContext?.actionContext.uoaIdentity,
    {assuranceResolver:viewer.uoaAssuranceResolver})
  return hierarchy.entries.find(entry=>entry.organizationId===organization.externalOrgId
    && entry.teamId===team.externalTeamId)?.label ?? null
}

/**
 * `GET /api/v1/messaging/channels/:channelId`. `null` means `channel_not_found`.
 */
export const readChannelForViewer = async (
  prisma: PrismaClient,
  viewer: ChannelDirectoryViewer,
  channelId: string,
): Promise<ChannelDirectoryEntry | null> => {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId, AND: [channelInTeamWhere(viewer.reach ?? viewer.teamId)] },
    include: { ...channelTeamInclude, members: rosterInclude },
  })
  if (!channel || channel.deletedAt || channel.organizationId !== viewer.organizationId) {
    return null
  }
  if (viewer.reach && (!channel.project || !isGuestOpenable(channel, viewer.userId))) return null

  if (channel.systemChannelType === 'client_channel') {
    const access = await resolveCommsActivityRoomAccess(prisma, {
      ...viewer, channelId, uoaIdentity: viewer.actorContext?.actionContext.uoaIdentity,
    })
    if (!access) return null
    const record = await mapChannelRecord(prisma, channel, viewer.userId, {...viewer,
      teamName:await readTeamLabel(prisma,viewer,channel.team)})
    // Participation is inherited from Clients, like a dashboard conversation;
    // no local channel membership is created and there is nothing to join.
    return { access: 'full', viewerIsMember: true,
      channel: { ...record, viewerIsMember: true, viewerCanPost: access.canPost } }
  }

  if (!channel.project) return null

  if (channel.dashboardId) {
    if (!(await canReadDashboardConversation(prisma, { ...viewer, sourceActor: viewer.actorContext,
      dashboardId: channel.dashboardId,
      uoaIdentity: viewer.actorContext?.actionContext.uoaIdentity,
    }))) return null
    return { access: 'full', channel: await mapChannelRecord(prisma, channel, viewer.userId, {...viewer, teamName:await readTeamLabel(prisma,viewer,channel.team)}),
      viewerIsMember: true }
  }

  const viewerIsMember = channel.members.some((member) => member.userId === viewer.userId)
  const full = async (): Promise<ChannelDirectoryEntry> => ({
    access: 'full',
    channel: await mapChannelRecord(prisma, channel, viewer.userId, {
      isOrganizationAdmin: viewer.isOrganizationAdmin,
      actorContext: viewer.actorContext,
      teamName: await readTeamLabel(prisma,viewer,channel.team),
    }),
    viewerIsMember,
  })

  // A direct message or a system surface: participation is the only key, and a
  // non-participant is told the room does not exist rather than that it is
  // closed. An organisation admin gets no exception here — a DM is not an
  // organisational resource to manage.
  if (!isDirectoryVisibleChannel(channel)) {
    return viewerIsMember ? await full() : null
  }

  if (viewerIsMember) return await full()

  // A public room is browsable without joining, so an organisation member gets
  // the whole record and a Join action rather than the limited shape.
  if (channel.visibility === 'public') return await full()

  // `private` is reserved for DMs and system surfaces, which the check above
  // already sent away. Reaching here means a standard row still carries it —
  // one the backfill missed, or one a future writer set — and the answer is
  // that the room does not exist, not a limited shape. Fail closed: the
  // limited arm below is only ever reached for `protected`.
  if (channel.visibility !== 'protected') return null

  // Discovery exposes the viewer's own request state without reading the roster.
  const pending = !channel.archivedAt && await prisma.message.findFirst({
    where: pendingRequestWhere(channel.id, viewer.userId), select: { id: true },
  })
  return {
    access: 'limited',
    accessRequestState: channel.archivedAt ? 'archived' : pending ? 'pending' : 'available',
    description: null,
    id: parseChannelId(channel.id),
    label: channel.label,
    members: [],
    projectName: channel.project.name,
    teamName: await readTeamLabel(prisma,viewer,channel.team),
    visibility: 'protected',
  }
}

/**
 * `GET /api/v1/messaging/channels/search`: the rooms `searchAdmittedChannels` admits, in the
 * directory's own shapes. Admission is inside that statement, before its limit;
 * this only draws each admitted room once. A protected room the viewer is not
 * in keeps the limited card; any other is its channel record.
 */
export const searchChannelsForViewer = async (
  prisma: PrismaClient,
  viewer: ChannelDirectoryViewer,
  input: { limit?: number; query: string },
): Promise<ChannelDirectoryEntry[]> => {
  const text = normalizeSearchText(input.query)
  if (text.length < 2) return []
  const exact = parseExactReferences(text)
  const rows = await searchAdmittedChannels(prisma, viewer, {
    text,
    lexical: buildLexicalTsQuery(exact.remainder),
    exactIds: [...exact.anyKind, ...(exact.byKind.channel ?? [])],
  }, Math.min(input.limit ?? 20, 50))
  if (rows.length === 0) return []

  // Every room is in the selected team: its label is read once, not per row.
  const teamLabels = new Map<string, Promise<string | null>>()
  const teamLabel = (teamId: string): Promise<string | null> => {
    const label = teamLabels.get(teamId) ?? prisma.team.findUniqueOrThrow({
      where: { id: teamId }, select: { name: true, externalTeamId: true },
    }).then((team) => readTeamLabel(prisma, viewer, team))
    teamLabels.set(teamId, label)
    return label
  }
  const fullIds = rows.filter((row) => row.access === 'full').map((row) => row.id)
  const limitedIds = rows.filter((row) => row.access === 'limited').map((row) => row.id)
  const [channels, pending, organization] = await Promise.all([
    fullIds.length > 0
      ? prisma.channel.findMany({
          where: { id: { in: fullIds } },
          include: {
            ...channelTeamInclude,
            members: { select: { userId: true, role: true }, orderBy: { createdAt: 'asc' } },
            threads: { where: { agentId: null }, orderBy: { createdAt: 'asc' }, take: 1, select: { id: true } },
          },
        })
      : [],
    limitedIds.length > 0
      ? prisma.message.findMany({
          where: { OR: limitedIds.map((id) => pendingRequestWhere(id, viewer.userId)) },
          select: { thread: { select: { channelId: true } } },
        })
      : [],
    fullIds.length > 0
      ? prisma.organization.findUnique({
          where: { id: viewer.organizationId },
          select: { externalOrgId: true },
        })
      : Promise.resolve(null),
  ])
  const channelById = new Map(channels.map((channel) => [channel.id, channel]))
  const pendingIds = new Set(pending.map((message) => message.thread.channelId))
  const defaultThreadByChannelId = new Map<string, string>()
  for (const channel of channels) {
    const existing = channel.threads[0]?.id
    if (existing) defaultThreadByChannelId.set(channel.id, existing)
  }
  const missingThreadChannels = channels.filter((channel) => !defaultThreadByChannelId.has(channel.id))
  if (missingThreadChannels.length > 0) {
    const created = await Promise.all(
      missingThreadChannels.map(async (channel) => [
        channel.id,
        channel.dashboardId
          ? (await prisma.thread.findFirstOrThrow({
              where: { channelId: channel.id }, orderBy: { createdAt: 'asc' }, select: { id: true },
            })).id
          : await ensureDefaultThread(prisma, channel.id),
      ] as const),
    )
    for (const [channelId, threadId] of created) defaultThreadByChannelId.set(channelId, threadId)
  }
  const allThreadIds = [...defaultThreadByChannelId.values()]
  const uniqueTeamIds = [...new Set(channels.map((channel) => channel.teamId))]
  const [unreadCountsByThread, lastMessageAtByThread, viewerTeamMembers] = channels.length > 0
    ? await Promise.all([
        loadUnreadCountsByThread(prisma, allThreadIds, viewer.userId),
        loadLastMessageAtByThread(prisma, allThreadIds),
        prisma.teamMember.findMany({
          where: { userId: viewer.userId, teamId: { in: uniqueTeamIds } },
          select: { teamId: true, role: true },
        }),
      ])
    : [new Map<string, number>(), new Map<string, string>(), []]
  const localTeamRoleByTeamId = new Map(viewerTeamMembers.map((member) => [member.teamId, member.role]))

  const entries = await Promise.all(rows.map(async (row): Promise<ChannelDirectoryEntry | null> => {
    if (row.access === 'limited') {
      return {
        access: 'limited',
        accessRequestState: pendingIds.has(row.id) ? 'pending' : 'available',
        description: null,
        id: parseChannelId(row.id),
        label: row.label,
        members: [],
        projectName: row.project_name,
        teamName: await teamLabel(row.team_id),
        visibility: 'protected',
      }
    }
    const channel = channelById.get(row.id)
    if (!channel) return null
    const defaultThreadId = defaultThreadByChannelId.get(channel.id)
    const viewerMembership = channel.members.find((member) => member.userId === viewer.userId)
    return {
      access: 'full',
      channel: await mapChannelRecord(prisma, channel, viewer.userId, {
        isOrganizationAdmin: viewer.isOrganizationAdmin,
        actorContext: viewer.actorContext,
        teamName: await teamLabel(channel.teamId),
        ...(defaultThreadId
          ? {
              prefetched: {
                defaultThreadId,
                unreadCount: unreadCountsByThread.get(defaultThreadId) ?? 0,
                lastMessageAt: lastMessageAtByThread.get(defaultThreadId) ?? null,
                channelMemberRole: viewerMembership?.role ?? null,
                externalOrgId: organization?.externalOrgId ?? null,
                localTeamRole: localTeamRoleByTeamId.get(channel.teamId) ?? null,
              },
            }
          : {}),
      }),
      viewerIsMember: Boolean(viewerMembership),
    }
  }))
  return entries.filter((entry): entry is ChannelDirectoryEntry => entry !== null)
}
