import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import type { BasisScopeRow } from '@nessie/runtime'
import { isFullUoaRole, isUoaGuestRole, type TeamMemberRecord } from '@nessie/schemas'

import { UoaRosterRejectedError, UoaRosterUnavailableError } from './uoa-org-request.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { latestAcceptedTeamInvitation } from './uoa-org-roster-invitations.js'

import { loadAgentDirectRoom } from './agent-direct-room.js'
import { resolveAgentConversation } from './agent-conversation.js'
import { ticketWorkAccessFor } from './ticket-workspace-admission.js'

/**
 * Which DM a piece of ticket work's card and news belong in, and what its
 * person may read of the ticket now
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Whose DM").
 * Nothing here opens a conversation; the card writer does, only when it writes.
 */

type Tx = Prisma.TransactionClient

/** Why a piece of work has no card: nobody's DM holds it, or that DM cannot take one now. */
export type TicketWorkCardRefusal =
  /** A shared agent's work nobody started, or an agent that has no one-person DM. */
  | 'nobody'
  /** The DM's person is no longer an active member of the organisation or cannot open the work's project now. */
  | 'person_lost_access'
  /** The DM is archived or deleted, or the project is archived or deleted. */
  | 'unavailable'
  /** The person deleted a card of this work in the DM: its news is muted there. */
  | 'muted'
  /** The ticket moved to a project the person cannot open, and no card exists to post under. */
  | 'ticket_moved_away'
  /** Bringing existing work over writes nothing for work that has a card anywhere in the DM. */
  | 'card_elsewhere'

export type CardWork = {
  id: string; agentId: string; taskId: string; projectId: string; startedByUserId: string | null
}

/** The DM a piece of work's card lives in, with what its messages are stamped with. */
export type TicketWorkCardRoom = {
  agentId: string
  channelId: string
  personUserId: string
  /** False when the ticket moved to a project this person cannot open: no ticket text then. */
  ticketReadable: boolean
  /** The ticket's current project. */
  ticketProjectId: string
  /**
   * The work's project, the ticket's current one when it is readable (the
   * text quotes the ticket), and a private agent's own conversation.
   */
  basis: BasisScopeRow[]
}

/**
 * Whose DM a piece of work's card is in (D2 "Whose DM"): a private agent's
 * work, whoever or whatever started it, is in its owner's home; a shared
 * team agent's is in the DM of the person whose move started it; work a shared
 * agent picked up unprompted is nobody's.
 */
const cardPerson = async (
  tx: Tx,
  organizationId: string,
  work: CardWork,
): Promise<{ personUserId: string; privateAgent: boolean } | { refusal: TicketWorkCardRefusal }> => {
  const agent = await tx.agent.findFirst({
    where: { id: work.agentId, organizationId, deletedAt: null, systemManaged: false },
    select: { agentKind: true, surfacePolicy: true, visibility: true, ownerUserId: true },
  })
  if (!agent) return { refusal: 'nobody' }
  const privateAgent = agent.visibility === 'private'
  const sharedTeamAgent = agent.agentKind === 'shared'
    && agent.surfacePolicy === 'shared' && agent.visibility === 'team'
  const personUserId = privateAgent ? agent.ownerUserId : sharedTeamAgent ? work.startedByUserId : null
  if (!personUserId) return { refusal: 'nobody' }
  return { personUserId, privateAgent }
}

type Recipient = {
  workId: string; organizationId: string; teamId: string; userId: string
  externalOrgId: string; externalTeamId: string; subject: string; standingId: string | null
}

export type TicketCardAdmission = { recipient?: Readonly<Recipient> | undefined }

type ReadRecipient = (
  team: { externalOrgId: string; externalTeamId: string },
  query: { subjectIds: string[]; status: 'ACTIVE'; includeGuests: true; limit: 1 },
) => Promise<{ items: TeamMemberRecord[]; meta: { hasMore: boolean } }>

/**
 * One recipient, for one delivery. Like the support reporter, this is a product
 * read of an exact subject in the source team. No person's authority is borrowed.
 * Resolve before taking product locks. An unavailable roster must retry the job.
 */
export const prepareTicketCardRecipient = async (
  db: PrismaClient, input: { organizationId: string; workId: string },
  read: ReadRecipient = (team, query) => listTeamMembers(team, query, {}, true),
  history?: Parameters<typeof latestAcceptedTeamInvitation>[2],
): Promise<Readonly<Recipient> | undefined> => {
  const { organizationId, workId } = input
  const organization = await db.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  const externalOrgId = organization?.externalOrgId
  if (!externalOrgId) return
  const work = await db.agentTicketWork.findFirst({ where: { id: workId, organizationId },
    select: { id: true, agentId: true, taskId: true, projectId: true, startedByUserId: true } })
  if (!work) return
  const who = await cardPerson(db, organizationId, work)
  if ('refusal' in who) return
  const userId = who.personUserId
  const teamId = await projectOwningTeamId(db, work.projectId)
  if (!teamId) return
  const team = await db.team.findFirst({ where: { id: teamId, externalOrgId, project: { organizationId } },
    select: { externalTeamId: true } })
  const externalTeamId = team?.externalTeamId
  if (!externalTeamId) return
  const person = await db.user.findUnique({ where: { id: userId },
    select: { uoaSub: true, guestSetups: { where: { teamId }, select: { standingId: true } } } })
  const subject = person?.uoaSub
  if (!subject) return
  const roster = await read({ externalOrgId, externalTeamId },
    { subjectIds: [subject], status: 'ACTIVE', includeGuests: true, limit: 1 }).catch((error: unknown) => {
    if (error instanceof UoaRosterRejectedError && error.statusCode === 404) return null
    throw error
  })
  if (!roster) return
  const [member] = roster.items
  if (roster.meta.hasMore || roster.items.length > 1 || (member && member.uoaSub !== subject)) {
    throw new UoaRosterUnavailableError('The ticket recipient did not match the requested team member.')
  }
  if (!member || member.status !== 'ACTIVE' || !(isFullUoaRole(member.orgRole) || isUoaGuestRole(member.orgRole))) {
    return
  }
  const guest = isUoaGuestRole(member.teamRole)
  const setup = person.guestSetups[0]
  if (guest ? !setup?.standingId : setup || !isFullUoaRole(member.teamRole) || !isFullUoaRole(member.orgRole)) return
  const standingId = guest
    ? await latestAcceptedTeamInvitation({ externalOrgId, externalTeamId }, subject, history) : null
  if (guest && (!standingId || standingId !== setup?.standingId)) return
  return { workId, organizationId, teamId, userId, externalOrgId, externalTeamId, subject, standingId }
}

const currentRecipient = async (
  tx: Tx,
  { workId, organizationId, teamId, userId }: Pick<Recipient, 'workId' | 'organizationId' | 'teamId' | 'userId'>,
  recipient: TicketCardAdmission['recipient'],
) => {
  const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { externalOrgId: true } })
  if (!org) return false
  if (!org.externalOrgId) return tx.organizationMember.count({
    where: { organizationId, userId, deactivatedAt: null, user: { uoaSub: null } },
  })
  if (!recipient || recipient.organizationId !== organizationId || recipient.externalOrgId !== org.externalOrgId
    || recipient.userId !== userId || recipient.teamId !== teamId || recipient.workId !== workId) return false
  const { externalOrgId, externalTeamId, subject, standingId } = recipient
  const team = await tx.team.count({
    where: { id: teamId, externalTeamId, externalOrgId, project: { organizationId } },
  })
  return team && tx.user.count({ where: { id: userId, uoaSub: subject,
    guestSetups: standingId ? { some: { teamId, standingId } } : { none: { teamId } } } })
}

/**
 * The DM for a piece of work's card. The person must be an active member of
 * the organisation and a member of the work's (live) project, by the rule
 * `ticketWorkspaceAdmissionWhere` uses for the workspace
 * (`ticketWorkAccessFor`); both are asked before the DM is resolved, so no
 * empty DM is opened for somebody who may not have a card. When the ticket
 * moved to a project they cannot open, the room is returned with
 * `ticketReadable: false`: the card writer then writes no new card and no
 * ticket text. `ticketProjectId` is the ticket's project as the writer read it
 * under the ticket's row lock (`lockTicketWorkRows`), the same read its words
 * come from.
 */
export const ticketWorkCardRoom = async (
  tx: Tx,
  input: TicketCardAdmission & { organizationId: string; work: CardWork; ticketProjectId: string | null },
): Promise<TicketWorkCardRoom | { refusal: TicketWorkCardRefusal }> => {
  const { work, organizationId, ticketProjectId } = input
  const who = await cardPerson(tx, organizationId, work)
  if ('refusal' in who) return who
  const teamId = await projectOwningTeamId(tx, work.projectId)
  if (!teamId || !ticketProjectId) return { refusal: 'unavailable' }
  const member = await currentRecipient(tx, {
    organizationId, workId: work.id, teamId, userId: who.personUserId,
  }, input.recipient)
  const access = member ? await ticketWorkAccessFor(tx, {
    viewer: { organizationId, teamId, userId: who.personUserId },
    workProjectId: work.projectId, ticketProjectId, activeOnly: true,
  }) : 'none'
  if (access === 'none') return { refusal: 'person_lost_access' }
  const home = await resolveAgentConversation(tx, {
    agentId: work.agentId, organizationId, onBehalfOfUserId: who.personUserId, teamId,
  })
  if (!home) return { refusal: 'nobody' }
  // Only an agent's one-person DM of the project's own team holds a project
  // conversation; anything else is no place for the card.
  const room = await loadAgentDirectRoom(tx, home.channelId)
  if (!room || room.agentId !== work.agentId || room.personUserId !== who.personUserId) return { refusal: 'nobody' }
  if (room.teamId !== teamId) return { refusal: 'nobody' }
  const ticketReadable = access === 'both'
  const projects = [...new Set([work.projectId, ...(ticketReadable ? [ticketProjectId] : [])])]
  return {
    agentId: work.agentId, channelId: room.channelId, personUserId: room.personUserId,
    ticketReadable, ticketProjectId,
    basis: [
      ...projects.map((scopeId) => ({ scopeType: 'project', scopeId })),
      ...(who.privateAgent ? [{ scopeType: 'agent', scopeId: work.agentId }] : []),
    ],
  }
}
