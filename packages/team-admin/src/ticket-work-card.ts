import type { Prisma } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { derivedUuid, type BasisScopeRow } from '@nessie/runtime'
import { TICKET_WORK_STARTED_METADATA_KEY, type TicketWorkStarted } from '@nessie/schemas'

import { loadAgentDirectRoom } from './agent-direct-room.js'
import { persistAgentNoticeMessage } from './agent-notice-message.js'
import { resolveAgentConversation } from './agent-conversation.js'
import { ensureBoundConversation } from './agent-source-conversation.js'
import { resolveTaskHomeBoard } from './board-placement.js'
import { isProjectAccessibleToUser } from './project-structure.js'

/**
 * A piece of ticket work's "Started work" card in an agent DM
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2;
 * docs/standards/ticket-work.md → "Started-work acknowledgement").
 *
 * The card lives in the DM's project conversation, one per (DM, agent,
 * project), opened by `ensureBoundConversation`. Its id is derived from the work
 * and that conversation, so a retry, a second job or a racing writer finds the
 * one already written, and after a move the next writer posts a fresh card in
 * the new conversation. Its news are replies under it (`ticket-work-news.ts`).
 */

const TITLE_MAX_CHARS = 120

type Tx = Prisma.TransactionClient

/**
 * What the card says, and what the agent later reads it as. The title is
 * ticket data: one line, quoted, and cut short, so it reads as the ticket's
 * name and never as words of the agent's own.
 */
export const ticketWorkStartedText = (input: {
  title: string | null
  externalKey: string | null
  boardName: string | null
  projectName: string
}): string => {
  const key = input.externalKey?.trim()
  const ticket = [quotedTicketTitle(input.title), key ? `(${key})` : null].filter(Boolean).join(' ')
  const place = input.boardName ? `on ${input.boardName} in ${input.projectName}` : `in ${input.projectName}`
  return `Started work on ${ticket} ${place}. I'll post progress in the ticket's work thread.`
}

/** A ticket's title as the card and its news quote it: one line, cut short. */
export const quotedTicketTitle = (title: string | null): string => {
  const line = (title ?? '').replace(/\s+/g, ' ').trim()
  const cut = line.length > TITLE_MAX_CHARS ? `${line.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…` : line
  return cut ? `"${cut}"` : 'an untitled ticket'
}

/** The card's id: one per piece of work in one conversation. */
export const ticketWorkCardMessageId = (workId: string, threadId: string): string =>
  derivedUuid(['ticket-work-card', workId, threadId])

/** Why a piece of work has no card: nobody's DM holds it, or that DM cannot take one now. */
export type TicketWorkCardRefusal =
  /** A shared agent's work nobody started, or an agent that has no one-person DM. */
  | 'nobody'
  /** The DM's person is no longer in the organisation or cannot open the project now. */
  | 'person_lost_access'
  /** The DM is archived or deleted, or the project is archived or deleted. */
  | 'unavailable'

/** Where a piece of work's card lives, with what its messages are stamped with. */
export type TicketWorkCardPlace = {
  agentId: string
  channelId: string
  threadId: string
  personUserId: string
  /** Ticket text is the project's; a private agent's conversation is its own too. */
  basis: BasisScopeRow[]
}

export type TicketWorkCardOutcome =
  | ({ outcome: 'card'; messageId: string; created: boolean } & TicketWorkCardPlace)
  | { outcome: 'none'; reason: TicketWorkCardRefusal }

type CardWork = { id: string; agentId: string; taskId: string; projectId: string; startedByUserId: string | null }

/**
 * Whose DM a piece of work's card is in (D2 "Whose DM"): a private agent's
 * work, whoever or whatever started it, is in its owner's home; a shared
 * team agent's is in the DM of the person whose move started it; work a shared
 * agent picked up unprompted is nobody's. The person must still be in the
 * organisation and able to open the project now, by membership
 * (`ticketWorkspaceAdmissionWhere` asks the same of the workspace), so a card
 * never shows a project its reader lost.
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
  const sharedTeamAgent = agent.agentKind === 'shared' && agent.surfacePolicy === 'shared' && agent.visibility === 'team'
  const personUserId = privateAgent ? agent.ownerUserId : sharedTeamAgent ? work.startedByUserId : null
  if (!personUserId) return { refusal: 'nobody' }
  return { personUserId, privateAgent }
}

/**
 * The project conversation a piece of work's card and news go in, opened if
 * needed, under `ensureBoundConversation`'s lock on (DM, agent, project): every
 * writer of this work's card or news in this DM waits for the one before it.
 */
export const ticketWorkCardPlace = async (
  tx: Tx,
  input: { organizationId: string; work: CardWork },
): Promise<TicketWorkCardPlace | { refusal: TicketWorkCardRefusal }> => {
  const { work, organizationId } = input
  const who = await cardPerson(tx, organizationId, work)
  if ('refusal' in who) return who
  const teamId = await projectOwningTeamId(tx, work.projectId)
  if (!teamId) return { refusal: 'unavailable' }
  const member = await tx.organizationMember.count({ where: { organizationId, userId: who.personUserId } })
  if (!member || !await isProjectAccessibleToUser(tx,
    { isOrganizationAdmin: false, organizationId, teamId, userId: who.personUserId }, work.projectId)) {
    return { refusal: 'person_lost_access' }
  }
  const home = await resolveAgentConversation(tx, {
    agentId: work.agentId, organizationId, onBehalfOfUserId: who.personUserId, teamId,
  })
  if (!home) return { refusal: 'nobody' }
  // Only an agent's one-person DM of the project's own team holds a project
  // conversation; anything else is no place for the card.
  const room = await loadAgentDirectRoom(tx, home.channelId)
  if (!room || room.agentId !== work.agentId || room.personUserId !== who.personUserId) return { refusal: 'nobody' }
  if (room.teamId !== teamId) return { refusal: 'nobody' }
  const bound = await ensureBoundConversation(tx, {
    channelId: room.channelId, agentId: room.agentId, personUserId: room.personUserId,
    kind: 'project', projectId: work.projectId,
  })
  if (bound.outcome === 'refused') return { refusal: 'unavailable' }
  return {
    agentId: work.agentId, channelId: room.channelId, threadId: bound.threadId, personUserId: room.personUserId,
    basis: [
      { scopeType: 'project', scopeId: work.projectId },
      ...(who.privateAgent ? [{ scopeType: 'agent', scopeId: work.agentId }] : []),
    ],
  }
}

/**
 * The work's card in its project conversation, written if it is missing. The
 * card is the agent's own `assistant` message, written by code, so its later
 * runs read it as something the agent said; `metadata.ticketWorkStarted` is
 * the `TicketWorkStarted` card's pointer. Ended work still gets one when news
 * arrives for it, so news never arrives without a card; only the started
 * acknowledgement asks for live work first.
 */
export const ensureTicketWorkCard = async (
  tx: Tx,
  input: { organizationId: string; workId: string; push: 'none' | 'normal' },
): Promise<TicketWorkCardOutcome> => {
  const work = await tx.agentTicketWork.findFirst({
    where: { id: input.workId, organizationId: input.organizationId },
    select: { id: true, agentId: true, taskId: true, projectId: true, startedByUserId: true },
  })
  if (!work) return { outcome: 'none', reason: 'nobody' }
  const place = await ticketWorkCardPlace(tx, { organizationId: input.organizationId, work })
  if ('refusal' in place) return { outcome: 'none', reason: place.refusal }
  const messageId = ticketWorkCardMessageId(work.id, place.threadId)
  const existing = await tx.message.findFirst({ where: { id: messageId, threadId: place.threadId }, select: { id: true } })
  if (existing) return { outcome: 'card', messageId, created: false, ...place }

  const task = await tx.task.findUnique({
    where: { id: work.taskId },
    select: { title: true, boardId: true, projectId: true, externalLink: { select: { externalKey: true } } },
  })
  const project = await tx.project.findUnique({ where: { id: work.projectId }, select: { name: true } })
  if (!task || !project) return { outcome: 'none', reason: 'unavailable' }
  const board = await resolveTaskHomeBoard(tx, task)
  const boardName = board ? (await tx.board.findUnique({ where: { id: board.id }, select: { name: true } }))?.name : null
  const started: TicketWorkStarted = { schemaVersion: 1, workId: work.id, taskId: work.taskId }
  await persistAgentNoticeMessage(tx, {
    messageId,
    agentId: work.agentId,
    channelId: place.channelId,
    threadId: place.threadId,
    organizationId: input.organizationId,
    content: ticketWorkStartedText({
      title: task.title,
      externalKey: task.externalLink?.externalKey ?? null,
      boardName: boardName ?? null,
      projectName: project.name,
    }),
    basis: place.basis,
    privateSources: [],
    metadata: { [TICKET_WORK_STARTED_METADATA_KEY]: started },
    push: input.push,
  })
  return { outcome: 'card', messageId, created: true, ...place }
}
