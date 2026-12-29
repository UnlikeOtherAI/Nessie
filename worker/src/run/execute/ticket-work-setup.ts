import type { Prisma, PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import {
  bindTicketExecutors,
  recordTicketWorkRunCost,
} from '@nessie/executor-manage'
import { ensureTicketWorkCheckBack } from '@nessie/team-admin'
import {
  BUILTIN_TOOL_DEFINITIONS,
  CHANNELS_INBOX_TOOL_DEFINITIONS,
  GOOGLE_FILE_TOOL_DEFINITIONS,
  MAIL_BRIDGE_TOOL_DEFINITIONS,
  MEMORY_SAVE_TOOL_ID,
  MICROSOFT_TOOL_DEFINITIONS,
  savesTicketComment,
  TICKET_RULE_HINT,
} from '@nessie/runtime'
import {
  TICKET_WORK_LIVE_STATUSES,
  TICKET_WORK_PURPOSE,
  TICKET_WORK_STEER_METADATA_KEY,
  type AuthorizedActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

import { loadTicketWorkCodingScopes, type TicketWorkCodingScope } from '../ticket-work-coding-sessions.js'

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

/**
 * A `ticket.work` run's setup (docs/standards/ticket-work.md → "A
 * `ticket.work` run acts as the agent"). Kept here rather than in
 * `run-setup.ts`, which is near its size cap.
 *
 * Such a run acts as its agent with no effective user, so:
 * - it is lent the ticket tools that have an agent task actor — reach through
 *   the agent's live binding, writes credited `agent:<id>` with the run — and
 *   only those its policy grants (`isProjectDelegatedRun`'s own arm);
 * - it is never offered, and refuses, the tools that act as or for a person or
 *   arm unattended work: schedules and every mail tool. Identity tools and
 *   setup verbs refuse on their own, because nothing admits them without a
 *   live person (`requireActingUserId`);
 * - its conversation is the agent's own replies and the messages people who
 *   can edit the board wrote in the thread (stamped `ticketWorkSteer`), never
 *   anything else a room might hold;
 * - it starts having read its ticket's project, because every kickoff is built
 *   from that ticket: what it writes outside that project's audience carries
 *   the project's basis.
 */

/**
 * The project tools a `ticket.work` run may be lent. Each has an agent task
 * actor path; the rest of the peer set needs a person (a ticket's creator or
 * assigner is checked against one,
 * a file is someone's upload), and creating boards or labels is a setup verb
 * for a live requester.
 */
export const TICKET_WORK_PROJECT_TOOL_IDS: ReadonlySet<string> = new Set([
  'ticket_list', 'ticket_read', 'ticket_board_read', 'ticket_update', 'ticket_move', 'ticket_transition',
  'ticket_checklist_read', 'ticket_checklist_apply', 'ticket_checklist_step_update', 'ticket_labels_read', 'ticket_comment_list', 'ticket_comment_add',
  'ticket_evals_read', 'ticket_evals_update',
  'ticket_research_ready',
  'ticket_attachment_list',
])

/**
 * Withheld from a `ticket.work` run and refused if called: without a person
 * behind the run they would fall back to the agent's own authority, which is
 * exactly the authority a ticket must not widen — an unattended schedule, a
 * mailbox granted to the agent, a person's Google or Microsoft account. `card_post` too: an
 * unattended run's card is answerable by anyone who reads the channel, and an
 * answer would steer the work from outside the board's editors, so the agent
 * asks through the ticket's comments instead.
 */
export const TICKET_WORK_PERSON_TOOL_IDS: ReadonlySet<string> = new Set([
  'card_post', 'send_message', 'agent_conversation_send',
  'app_search', 'app_connect_request',
  'schedule_message', 'schedule_task', 'list_scheduled_tasks', 'cancel_scheduled_task',
  'email_list', 'email_search', 'email_read', 'email_send', 'email_account_list', 'email_account_connect',
  'email_account_check', 'email_account_disconnect', 'email_account_agent_access',
  'gmail_search', 'gmail_thread_read', 'gmail_message_read', 'gmail_draft_create', 'gmail_draft_update',
  'gmail_draft_send', 'gmail_accounts_list', 'gmail_labels_list', 'gmail_organise', 'gmail_attachment_read', 'gmail_attachment_save',
  'calendar_list', 'calendar_events_list', 'calendar_freebusy', 'calendar_event_create',
  'calendar_event_update', 'calendar_event_cancel', 'calendar_event_respond', 'contacts_search',
  'mailbox_accounts_list', 'mailbox_folders_list', 'mailbox_search', 'mailbox_read',
  'mailbox_attachment_read', 'mailbox_attachment_save', 'mailbox_mark_read', 'mailbox_organise',
  'mailbox_compose', 'mailbox_send', 'mail_present',
  'slack_conversations_list', 'slack_messages_search', 'slack_thread_read', 'slack_message_post',
  // A person's Google Drive and Microsoft 365 accounts, like their Gmail.
  ...GOOGLE_FILE_TOOL_DEFINITIONS.map((tool) => tool.id),
  ...MICROSOFT_TOOL_DEFINITIONS.map((tool) => tool.id),
  ...MAIL_BRIDGE_TOOL_DEFINITIONS.map((tool) => tool.id),
  ...CHANNELS_INBOX_TOOL_DEFINITIONS.map((tool) => tool.id),
])

/**
 * Builtin tools whose own admission always refuses `ticket.work` runs
 * (e.g. `dev_builds` / `dev_build_read` require `ticketWorkId: null` in
 * `dev-build-tools.ts`). Withheld from the catalog so ticket runs do not spend
 * turns loading and calling tools that cannot succeed here.
 */
export const TICKET_WORK_UNAVAILABLE_TOOL_IDS: ReadonlySet<string> = new Set([
  'dev_builds', 'dev_build_read',
])

/** Structural, from the run's own action purpose. A context-less caller (a partial fixture) is no ticket work. */
export const isTicketWorkRun = (actorContext: Pick<AuthorizedActionContext, 'actionContext'> | undefined): boolean =>
  actorContext?.actionContext?.purpose === TICKET_WORK_PURPOSE

/**
 * A `ticket.work` run takes no recalled history and no recalled memory. Its
 * work thread is a conversation with its agent, so recall would search that
 * same thread — and return the messages its conversation window leaves out:
 * another agent's replies, a person's unstamped words. What the run knows is
 * its kickoff, rebuilt from the record, and that filtered window.
 */
export const ticketWorkRecallSkipped = (
  actorContext: Pick<AuthorizedActionContext, 'actionContext'> | undefined,
): boolean => isTicketWorkRun(actorContext)

/**
 * Single project scope for explicit memory reads (`memory_search`, `memory_read`,
 * and context-source rechecks) during a `ticket.work` run. Returns `undefined`
 * outside `ticket.work`, the verified live ticket work's `projectId` inside
 * `ticket.work`, or `null` when the work row cannot be verified in this run's
 * agent, thread, organisation and team (fail-closed).
 */
export const resolveTicketWorkMemoryProjectId = async (
  prisma: Pick<PrismaClient, 'agentTicketWork' | 'project'>,
  actorContext: Pick<AuthorizedActionContext, 'actionContext'> | undefined,
  run: { agentId: string; organizationId: string; teamId: string | null; threadId: string },
): Promise<string | null | undefined> => {
  if (!isTicketWorkRun(actorContext)) return undefined
  const workId = actorContext?.actionContext.ticketWorkId
  if (!workId || !run.teamId) return null
  const work = await prisma.agentTicketWork.findFirst({
    where: {
      id: workId,
      agentId: run.agentId,
      organizationId: run.organizationId,
      threadId: run.threadId,
    },
    select: { projectId: true },
  })
  if (!work) return null
  const inTeam = await prisma.project.count({
    where: {
      id: work.projectId,
      organizationId: run.organizationId,
      deletedAt: null,
      AND: [projectInTeamWhere(run.teamId, null)],
    },
  })
  return inTeam > 0 ? work.projectId : null
}

/** Why a tool refuses on a `ticket.work` run, or null when it may run. */
export const ticketWorkToolRefusal = (
  toolName: string,
  actorContext: Pick<AuthorizedActionContext, 'actionContext'> | undefined,
): string | null =>
  isTicketWorkRun(actorContext) && TICKET_WORK_PERSON_TOOL_IDS.has(toolName)
    ? `${toolName} needs a person behind the run, and ticket work has none: you act as yourself. `
      + 'Comment on the ticket to ask the people on it instead.'
    : null

/**
 * Where a `ticket.work` run may put what it read from its machine
 * (docs/plans/2026-09-23-ticket-driven-agents/machine-access.md → "Disclosure"):
 * only that ticket (its comments, checklists and evals) and its work thread — the run's own replies. The
 * run is stamped with its thread's channel as the launch conversation, which
 * already admits host output to that project's board; this is narrower. Once
 * a machine has answered, every tool that writes somewhere else refuses:
 * another channel, another ticket, a document, a mail, a peer. What stays:
 * commenting on, moving or transitioning its own ticket, and its checklists
 * and evals — the other ticket a call names is refused at `authorizeToolExecution`
 * (`ticketWorkStandingRefusal`), and `ticket_comment_add` admits only this
 * ticket anyway (`assertProjectWriteDestination`) — `check_back_in`, which
 * writes only its own reminder, the coding session tools, which are the
 * machine's own and are not builtins, and `memory_save` when it names a
 * person's comment: what is kept is then cut from that comment, never from
 * the call (`ticket-rule.ts`).
 */
export const TICKET_WORK_HOST_OUTPUT_REFUSAL = 'This run has read the machine\'s output, which may be posted only to '
  + 'this ticket (comments, checklists, evals) and its work thread: say it there instead.'

export const TICKET_WORK_HOST_OUTPUT_WRITES: ReadonlySet<string> = new Set([
  'ticket_comment_add', 'ticket_move', 'ticket_transition', 'check_back_in',
  // Read by exactly the people who read the ticket's comments.
  'ticket_checklist_apply', 'ticket_checklist_step_update', 'ticket_evals_update',
  // Each Dev handler verifies the exact work and project from the run and the
  // session or task. No arbitrary Dev destination or general ticket edit is admitted.
  'dev_thread_start', 'dev_thread_send', 'dev_thread_configure', 'dev_thread_move', 'dev_thread_recover',
  'dev_thread_interrupt', 'dev_thread_coordinate', 'dev_thread_publish', 'dev_thread_provision',
  'dev_thread_review', 'dev_thread_organize', 'dev_thread_group',
])

const WRITING_TOOL_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TOOL_DEFINITIONS.filter((tool) => !tool.safe).map((tool) => tool.id),
)

/** Why a tool refuses on a `ticket.work` run that has read host output, or null. */
export const ticketWorkHostOutputRefusal = (
  toolName: string,
  context: {
    actorContext: Pick<AuthorizedActionContext, 'actionContext'> | undefined
    consumedSources?: { hostOutputScopes: () => readonly unknown[] } | undefined
  },
  args: Record<string, unknown> = {},
): string | null => isTicketWorkRun(context.actorContext)
  && (context.consumedSources?.hostOutputScopes().length ?? 0) > 0
  && WRITING_TOOL_IDS.has(toolName)
  && !TICKET_WORK_HOST_OUTPUT_WRITES.has(toolName)
  && !(toolName === MEMORY_SAVE_TOOL_ID && savesTicketComment(args))
  ? TICKET_WORK_HOST_OUTPUT_REFUSAL + (toolName === MEMORY_SAVE_TOOL_ID ? ` ${TICKET_RULE_HINT}` : '')
  : null

export type TicketWorkRunFacts = {
  boardResearch?: boolean
  /** The record has started a coding session, ever: what its machine answered is in its history. */
  heldSessions: boolean
  live: boolean
  projectId: string
  taskId: string
  workId: string
}

/**
 * The work record this run serves, re-read at setup: it must name this agent
 * and this thread. Null for any other run, and for a `ticket.work` run whose
 * record does not match — which is then lent no ticket tools at all.
 */
export const loadTicketWorkRunFacts = async (
  prisma: Pick<PrismaClient, 'agentTicketWork'>,
  input: {
    actorContext: Pick<AuthorizedActionContext, 'actionContext'>
    agentId: string
    threadId: string
  },
): Promise<TicketWorkRunFacts | null> => {
  const workId = input.actorContext.actionContext.ticketWorkId
  if (!isTicketWorkRun(input.actorContext) || !workId) return null
  const work = await prisma.agentTicketWork.findFirst({
    where: { id: workId, agentId: input.agentId, threadId: input.threadId },
    select: { projectId: true, sessionIds: true, taskId: true, status: true, boardResearchAuthorization: true },
  })
  return work
    ? {
        ...(work.boardResearchAuthorization ? { boardResearch: true } : {}),
        heldSessions: work.sessionIds.length > 0,
        live: LIVE.has(work.status),
        projectId: work.projectId,
        taskId: work.taskId,
        workId,
      }
    : null
}

/** Bind the available Computers grants afresh and scope coding sessions per machine. */
export type TicketWorkMachine = { bound: boolean; coding: TicketWorkCodingScope[] }

export const bindTicketWorkMachine = async (
  prisma: PrismaClient,
  input: { job: RunExecuteJobPayload; runId: string; workId: string },
): Promise<TicketWorkMachine> => {
  await bindTicketExecutors(prisma, input)
  const bound = await prisma.executorBinding.count({ where: { runId: input.runId, ticketWorkId: input.workId } }) > 0
  return { bound, coding: await loadTicketWorkCodingScopes(prisma, input) }
}

/**
 * A `ticket.work` run's own Nessie cost, once its ledger rows are written: it
 * is retained beside coding cost as history, without a ticket-level stop.
 * Never fails the run it describes.
 */
export const recordTicketWorkRunSpend = async (
  prisma: PrismaClient,
  input: { actorContext: Pick<AuthorizedActionContext, 'actionContext'>; runId: string },
): Promise<void> => {
  const workId = input.actorContext.actionContext.ticketWorkId
  if (!isTicketWorkRun(input.actorContext) || !workId) return
  await recordTicketWorkRunCost(prisma, { runId: input.runId, workId }).catch((error: unknown) => {
    console.warn('[worker] could not add the run\'s cost to its ticket\'s work', input.runId, error)
  })
}

/**
 * After a `ticket.work` run finishes or fails: live work with no pending
 * reminder gets an hourly one, so an assigned ticket is never left unchecked
 * (`ensureTicketWorkCheckBack`). Never fails the run it follows.
 */
export const armTicketWorkCheckBack = async (
  prisma: PrismaClient,
  input: { actorContext: Pick<AuthorizedActionContext, 'actionContext'>; runId: string },
): Promise<void> => {
  const workId = input.actorContext.actionContext.ticketWorkId
  if (!isTicketWorkRun(input.actorContext) || !workId) return
  await ensureTicketWorkCheckBack(prisma, { workId, runId: input.runId }).catch((error: unknown) => {
    console.warn('[worker] could not arm the ticket\'s hourly check', input.runId, error)
  })
}

/** The lent tools that change a ticket — its fields, its column, its status. */
const TICKET_WORK_WRITE_TOOL_IDS: ReadonlySet<string> = new Set(['ticket_update', 'ticket_move', 'ticket_transition'])

/**
 * A run of work that has already ended — its kickoff pended while the ticket
 * left the flow, say — reads and comments, and changes nothing: it could
 * otherwise move the ticket straight back into the flow on a stale plan.
 */
export const withoutEndedWorkWrites = (
  lent: Set<string>,
  ticketWork: Pick<TicketWorkRunFacts, 'live'> | null,
): Set<string> =>
  ticketWork && !ticketWork.live ? new Set([...lent].filter((id) => !TICKET_WORK_WRITE_TOOL_IDS.has(id))) : lent

/**
 * The messages a `ticket.work` run's conversation admits: the agent's own
 * replies and people's stamped messages in the thread. Kickoffs and wake rows
 * are `system` and never loaded; the current kickoff is the run's prompt.
 */
export const ticketWorkConversationWhere = (agentId: string): Prisma.MessageWhereInput => ({
  OR: [
    { role: 'assistant', agentId },
    { role: 'user', metadata: { path: [TICKET_WORK_STEER_METADATA_KEY], equals: true } },
    { role: 'system', metadata: { path: ['kind'], equals: 'coding_session_steered' } },
  ],
})
