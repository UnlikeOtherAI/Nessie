import type { Pool } from 'pg'

import type {
  ConsolidationMemoryCandidate,
  ConsolidationRunContext,
  ConsolidationThreadMessage,
} from './consolidate.js'

/**
 * The deterministic episode a run leaves: what was asked and how it went,
 * written without a model call. A completed run's reply records an unverified
 * agent report, not proof of task success. A failed or cancelled episode records
 * where it stopped and which tools
 * it tried, so a later run can learn from the failure
 * (docs/standards/disclosure-boundaries.md → "Learning after a run").
 */

const MAX_SOURCE_PREVIEW_CHARS = 320
/** Tool names an episode lists, in the order the run called them. */
const MAX_EPISODE_TOOLS = 20
/** Tool-call ids an episode's metadata keeps as evidence. */
const MAX_EPISODE_TOOL_CALL_IDS = 50

export const collapseWhitespace = (value: string): string =>
  value.replace(/\s+/g, ' ').trim()

export const truncateText = (value: string, maxChars = MAX_SOURCE_PREVIEW_CHARS): string => {
  const collapsed = collapseWhitespace(value)
  if (collapsed.length <= maxChars) {
    return collapsed
  }

  return `${collapsed.slice(0, maxChars - 3).trimEnd()}...`
}

const buildTaskDescription = (run: ConsolidationRunContext): string => {
  const title = run.task_title ? truncateText(run.task_title, 180) : ''
  const purpose = run.task_purpose ? truncateText(run.task_purpose, 220) : ''

  if (title && purpose && title !== purpose) {
    return `${title}: ${purpose}`
  }

  return title || purpose || 'untitled task'
}

const triggerOf = (
  run: ConsolidationRunContext,
  messages: ConsolidationThreadMessage[],
): ConsolidationThreadMessage | null =>
  run.trigger_message_id
    ? messages.find((message) => message.id === run.trigger_message_id && message.role === 'user') ?? null
    : null

export const buildEpisodicCandidate = (
  run: ConsolidationRunContext,
  messages: ConsolidationThreadMessage[],
): ConsolidationMemoryCandidate | null => {
  // The bounded tail also contains earlier turns and other agents' replies.
  // Only the exact reply committed by this run can describe its outcome. A
  // quiet, reaction-only or legacy run has no such proof and gets no episode.
  const assistantMessage = messages.find((message) =>
    message.client_message_id === `run-reply:${run.run_id}`
    && ((message.role === 'assistant' && message.agent_id === run.agent_id)
      || (message.role === 'user'
        && typeof message.metadata === 'object' && message.metadata !== null
        && !Array.isArray(message.metadata)
        && (message.metadata as Record<string, unknown>)['delegatedFromRunId'] === run.run_id)))
  if (!assistantMessage) return null
  const userMessage = triggerOf(run, messages)

  const parts = [
    // Bounded recall must retain a qualified miss before the much longer request.
    `Agent reply (unverified): ${truncateText(assistantMessage.content)}.`,
    `Run execution completed for ${buildTaskDescription(run)}.`,
    userMessage ? `User requested: ${truncateText(userMessage.content)}.` : null,
  ].filter((part): part is string => Boolean(part))

  return {
    about: null,
    agentDocument: null,
    cardSlot: null,
    classification: null,
    content: collapseWhitespace(parts.join(' ')),
    importance: 0.64,
    kind: 'experience',
    memoryCategory: 'intent',
    memoryType: 'episodic',
    privateConversationSources: [userMessage, assistantMessage].flatMap(
      (message) => message?.privateConversationSources ?? [],
    ),
    sourceMessageIds: [userMessage?.id, assistantMessage.id].filter(
      (id): id is string => Boolean(id),
    ),
    subject: null,
  }
}

/** What an unsuccessful run's episode is built from, beyond its thread. */
export type UnsuccessfulRunFacts = {
  /** The failure notice the run posted (its translation key or its words), if any. */
  failureNotice: string | null
  toolCallIds: string[]
  /** Tool names in the order the run called them; a wait's own status reads are not steps. */
  toolNames: string[]
}

export const loadUnsuccessfulRunFacts = async (
  pool: Pick<Pool, 'query'>,
  run: Pick<ConsolidationRunContext, 'run_id' | 'thread_id'>,
): Promise<UnsuccessfulRunFacts> => {
  const [calls, notice] = await Promise.all([
    pool.query(
      `SELECT id::text AS id, tool_name FROM tool_calls
       WHERE run_id = $1::uuid AND parent_tool_call_id IS NULL
       ORDER BY started_at ASC, id ASC
       LIMIT ${MAX_EPISODE_TOOL_CALL_IDS}`,
      [run.run_id],
    ),
    pool.query(
      `SELECT COALESCE(metadata->'agentFailureNotice'->>'key', content) AS notice FROM messages
       WHERE thread_id = $1::uuid AND client_message_id = $2 AND deleted_at IS NULL
       LIMIT 1`,
      [run.thread_id, `run-error:${run.run_id}`],
    ),
  ])
  const rows = calls.rows as { id: string; tool_name: string }[]
  return {
    failureNotice: (notice.rows[0] as { notice: string | null } | undefined)?.notice ?? null,
    toolCallIds: rows.map((row) => row.id),
    toolNames: rows.map((row) => row.tool_name),
  }
}

/**
 * The episode of a run that failed or was cancelled: what was asked, where it
 * stopped and what it tried, at the importance of an ordinary memory. It is
 * the room's, like a completed run's episode, and never widened to the team
 * (it carries no classification). `episode` is its structured evidence.
 */
export const buildUnsuccessfulRunEpisode = (
  run: ConsolidationRunContext,
  messages: ConsolidationThreadMessage[],
  facts: UnsuccessfulRunFacts,
): ConsolidationMemoryCandidate => {
  const outcome = run.run_status === 'cancelled' ? 'cancelled' : 'failed'
  const userMessage = triggerOf(run, messages)
  const tools = facts.toolNames.slice(0, MAX_EPISODE_TOOLS)
  const stopped = facts.failureNotice
    ? truncateText(facts.failureNotice, 200)
    : outcome === 'cancelled' ? 'cancelled before it finished' : 'an error'
  const parts = [
    `Run ${outcome} for ${buildTaskDescription(run)}.`,
    userMessage ? `User asked: ${truncateText(userMessage.content)}.` : null,
    `Stopped: ${stopped}.`,
    tools.length > 0 ? `Tried: ${tools.join(', ')}.` : 'Tried: no tools.',
  ].filter((part): part is string => Boolean(part))

  return {
    about: null,
    agentDocument: null,
    cardSlot: null,
    classification: null,
    content: collapseWhitespace(parts.join(' ')),
    episode: {
      failureReason: facts.failureNotice,
      outcome,
      toolCallIds: facts.toolCallIds,
      toolNames: facts.toolNames,
    },
    importance: 0.5,
    kind: 'experience',
    memoryCategory: 'intent',
    memoryType: 'episodic',
    privateConversationSources: userMessage?.privateConversationSources ?? [],
    sourceMessageIds: userMessage ? [userMessage.id] : [],
    subject: null,
  }
}
