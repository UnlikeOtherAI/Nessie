import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'

import type {
  CaptureConfig,
  CapturedThought,
  ThoughtMemoryCategory,
  ThoughtMemoryType,
} from './capture.js'
import { captureThought } from './capture.js'
import {
  extractConsolidationCandidates,
  normalizeConsolidationCandidateKey,
  type ConsolidationCandidateExtractor,
  type ExtractedConsolidationCandidate,
} from './consolidation-candidates.js'
import {
  decideMemoryMerge,
  filingForKind,
  mentionsPrivateSource,
  privateSourceIdentifiers,
  refreshRepeatedMemory,
  supersedeMemory,
  teamShareableText,
} from './consolidation-filing.js'
import { attachConsolidationDisclosureSources } from './consolidation-disclosure-sources.js'
import { parseAndVerifyMemoryConsolidationJobPayload } from './consolidation-origin.js'
import {
  appliedToAgentDocument,
  audienceOf,
  embedWrites,
  isSharedAgent,
  memoryMetadata,
  planMemoryWrites,
  sourceNames,
  type MemoryWrite,
} from './consolidation-writes.js'
import type { PrivateConversationSource } from './disclosure-sources.js'

const DEFAULT_THREAD_TAIL_LIMIT = 12
const MAX_SOURCE_PREVIEW_CHARS = 320

export type ConsolidationRunContext = {
  run_id: string
  agent_id: string
  channel_id: string
  channel_visibility?: string | null
  finished_at: Date | string | null
  organization_id: string
  project_id: string | null
  run_status: string
  task_purpose: string | null
  task_status: string
  task_title: string | null
  task_project_id: string | null
  team_id: string | null
  /** The owning team of the run's room: its project's (`Project.teamId`). */
  owning_team_id: string | null
  thread_id: string
  trigger_message_id: string | null
  /** Who the agent belongs to: a private agent's memories stay with its owner. */
  agent_kind?: string | null
  agent_owner_user_id?: string | null
  agent_visibility?: string | null
}

export type ConsolidationThreadMessage = {
  agent_id: string | null
  client_message_id?: string | null
  content: string
  created_at: Date | string
  id: string
  metadata?: unknown
  on_behalf_of_user_id?: string | null
  privateConversationSources?: PrivateConversationSource[]
  role: string
  user_id: string | null
}

export type ConsolidationMemoryCandidate = Omit<ExtractedConsolidationCandidate, 'memoryCategory'> & {
  memoryCategory: ThoughtMemoryCategory
  memoryType: ThoughtMemoryType
}

/**
 * A durable preference about how a private agent works, stated by its owner,
 * to merge into its `personality.md` or `AGENTS.md` as a new version through
 * the agent page's field authority. True when it landed; false leaves it the
 * person's own preference memory.
 */
export type AgentPreferenceWrite = (input: {
  about: string | null
  agentId: string
  document: 'instructions' | 'personality'
  organizationId: string
  runId: string
  teamId: string
  text: string
  userId: string
}) => Promise<boolean>

export type ConsolidateRunMemoriesInput = RunMemoryConsolidateJobPayload & {
  threadTailLimit?: number
}

export type ConsolidationConfig = CaptureConfig & {
  extractCandidates: ConsolidationCandidateExtractor
  /** The agent-document writer; without it an agent preference stays personal. */
  applyAgentPreference?: AgentPreferenceWrite
  /**
   * The person whose delegation admits this run's memories to the memory
   * service, for an agent whose memory is on there: every memory filed is
   * marked waiting for them, and the admission that follows (or a later run of
   * theirs, when it fails) clears the mark. Absent: nothing is admitted.
   */
  admitAs?: string | null
}

export type ConsolidatedRunMemory = {
  thought: CapturedThought
  memoryCategory: ThoughtMemoryCategory
  memoryType: ThoughtMemoryType
}

export type ConsolidateRunMemoriesOutput = {
  candidateCount: number
  captured: ConsolidatedRunMemory[]
  duplicateCount: number
  /** Whether the one answer classified candidates for the team (a shared agent's run). */
  classified?: boolean
  /** Agent preferences merged into the agent's own documents. */
  documentUpdates?: number
  /** Widenings the plain check refused: those memories stayed with their source. */
  refusedWidenings?: number
  /** Repeats that refreshed the memory they repeat instead of adding one. */
  repeatsUpdated?: number
  supersededCount?: number
  /** Memories widened to the whole team. */
  teamShared?: number
  skippedReason?: string
}

const collapseWhitespace = (value: string): string =>
  value.replace(/\s+/g, ' ').trim()

const truncateText = (value: string, maxChars = MAX_SOURCE_PREVIEW_CHARS): string => {
  const collapsed = collapseWhitespace(value)
  if (collapsed.length <= maxChars) {
    return collapsed
  }

  return `${collapsed.slice(0, maxChars - 3).trimEnd()}...`
}

const boundedTailLimit = (requested: number | undefined): number => {
  if (requested === undefined || !Number.isFinite(requested) || requested < 1) {
    return DEFAULT_THREAD_TAIL_LIMIT
  }
  // The trigger and the reply each need a reserved place when both exist.
  return Math.min(DEFAULT_THREAD_TAIL_LIMIT, Math.max(2, Math.floor(requested)))
}

const buildTaskDescription = (run: ConsolidationRunContext): string => {
  const title = run.task_title ? truncateText(run.task_title, 180) : ''
  const purpose = run.task_purpose ? truncateText(run.task_purpose, 220) : ''

  if (title && purpose && title !== purpose) {
    return `${title}: ${purpose}`
  }

  return title || purpose || 'untitled task'
}

const buildEpisodicCandidate = (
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
  const userMessage = run.trigger_message_id
    ? messages.find((message) => message.id === run.trigger_message_id && message.role === 'user')
    : null

  const parts = [
    `Run completed for ${buildTaskDescription(run)}.`,
    userMessage ? `User asked: ${truncateText(userMessage.content)}.` : null,
    assistantMessage ? `Agent outcome: ${truncateText(assistantMessage.content)}.` : null,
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

export const selectConsolidationCandidates = (
  run: ConsolidationRunContext,
  messages: ConsolidationThreadMessage[],
  extracted: ExtractedConsolidationCandidate[],
): ConsolidationMemoryCandidate[] => {
  const candidates = [
    buildEpisodicCandidate(run, messages),
    ...extracted
      .sort((left, right) => right.importance - left.importance)
      .map((candidate) => ({ ...candidate, memoryType: filingForKind(candidate.kind).memoryType })),
  ].filter((candidate): candidate is ConsolidationMemoryCandidate => Boolean(candidate))

  const byKey = new Map<string, ConsolidationMemoryCandidate>()
  for (const candidate of candidates) {
    const key = normalizeConsolidationCandidateKey(candidate.content)
    if (!key || byKey.has(key)) {
      continue
    }
    byKey.set(key, candidate)
  }

  return [...byKey.values()]
}

const loadRunContext = async (
  input: ConsolidateRunMemoriesInput,
  config: CaptureConfig,
): Promise<ConsolidationRunContext | null> => {
  const result = await config.pool.query(
    `SELECT
       r.id AS run_id,
       r.agent_id,
       r.thread_id,
       r.trigger_message_id,
       r.status::text AS run_status,
       r.finished_at,
       task.status::text AS task_status,
       task.title AS task_title,
       task.purpose AS task_purpose,
       task.project_id AS task_project_id,
       channel.id AS channel_id,
       channel.visibility::text AS channel_visibility,
       channel.organization_id,
       channel.team_id,
       team.project_id,
       channel_project.team_id AS owning_team_id,
       agent.agent_kind::text AS agent_kind,
       agent.visibility::text AS agent_visibility,
       agent.owner_user_id AS agent_owner_user_id
     FROM runs AS r
     JOIN agents AS agent
       ON agent.id = r.agent_id
     JOIN tasks AS task
       ON task.id = $2::uuid
      AND task.run_id = r.id
     JOIN threads AS thread
       ON thread.id = r.thread_id
     JOIN channels AS channel
       ON channel.id = thread.channel_id
     JOIN teams AS team
       ON team.id = channel.team_id
     JOIN projects AS channel_project
       ON channel_project.id = channel.project_id
     WHERE r.id = $1::uuid
     LIMIT 1`,
    [input.runId, input.taskId],
  )

  return result.rows[0] as ConsolidationRunContext | undefined ?? null
}

export const loadThreadTail = async (
  run: ConsolidationRunContext,
  limit: number,
  config: Pick<CaptureConfig, 'pool'>,
): Promise<ConsolidationThreadMessage[]> => {
  // Skip anything carrying a disclosure basis. Consolidation writes what it
  // reads back as a CHANNEL-audience thought, which then feeds every channel
  // member's future recall — so a restricted reply consolidated here would be
  // laundered into unrestricted memory, defeating the message predicate
  // entirely. Skip rather than inherit: a thought has one audience, and the
  // conservative choice is not to create it. See
  // docs/plans/2026-08-11-disclosure-boundaries-build.md.
  const result = await config.pool.query(
    `WITH tail AS (
       SELECT id, role::text, content, user_id, agent_id, on_behalf_of_user_id,
              client_message_id, metadata, created_at
       FROM messages m
       WHERE thread_id = $1::uuid
         AND deleted_at IS NULL
         AND (created_at <= COALESCE($2::timestamptz, now())
           OR client_message_id = $4 OR id = $5::uuid)
         AND NOT EXISTS (
           SELECT 1 FROM message_basis_scopes mbs WHERE mbs.message_id = m.id
         )
       ORDER BY COALESCE(client_message_id = $4, false) DESC,
                COALESCE(id = $5::uuid, false) DESC, created_at DESC, id DESC
       LIMIT $3
     )
     SELECT * FROM tail ORDER BY created_at ASC, id ASC`,
    [run.thread_id, run.finished_at, boundedTailLimit(limit),
      `run-reply:${run.run_id}`, run.trigger_message_id],
  )

  return attachConsolidationDisclosureSources(
    config.pool,
    {
      channelId: run.channel_id,
      channelVisibility: run.channel_visibility ?? null,
      messages: result.rows as ConsolidationThreadMessage[],
    },
  )
}

const skipped = (skippedReason: string): ConsolidateRunMemoriesOutput => ({
  candidateCount: 0, captured: [], duplicateCount: 0, skippedReason,
})

export const consolidateRunMemories = async (
  input: ConsolidateRunMemoriesInput,
  config: ConsolidationConfig,
): Promise<ConsolidateRunMemoriesOutput> => {
  const payload = parseAndVerifyMemoryConsolidationJobPayload(input)
  const { origin, source } = payload
  const run = await loadRunContext(payload, config)
  if (!run) {
    return skipped('missing_run')
  }

  if (run.run_status !== 'completed') {
    return skipped('run_not_completed')
  }
  if (run.organization_id !== source.organizationId) {
    return skipped('source_organization_mismatch')
  }
  if (run.agent_id !== source.agentId) {
    return skipped('source_agent_mismatch')
  }
  if (run.thread_id !== source.threadId) {
    return skipped('source_thread_mismatch')
  }
  if (run.channel_id !== source.channelId) {
    return skipped('source_channel_mismatch')
  }
  if (
    run.task_project_id
    && run.task_project_id !== source.projectId
  ) {
    return skipped('source_project_mismatch')
  }
  if (!run.team_id) {
    return skipped('missing_memory_scope')
  }

  const messages = await loadThreadTail(
    run,
    boundedTailLimit(input.threadTailLimit),
    config,
  )
  // A shared (team) agent's run is classified in the same one answer; a
  // private agent's memories all stay with its owner, so nothing is asked.
  const shared = isSharedAgent(run)
  const extracted = await extractConsolidationCandidates({
    classify: shared,
    extract: config.extractCandidates,
    messages,
  })
  const candidates = selectConsolidationCandidates(run, messages, extracted)
  const teamId = run.owning_team_id ?? run.team_id
  const identifiers = shared
    ? privateSourceIdentifiers({
      ...await sourceNames(config, run, messages),
      texts: messages.map((message) => message.content),
    })
    : null

  const writes: MemoryWrite[] = []
  let refusedWidenings = 0
  for (const candidate of candidates) {
    const planned = planMemoryWrites(candidate, { messages, run, shared })
    if (shared && candidate.classification && planned.widen) {
      const text = teamShareableText({ ...candidate.classification, content: candidate.content, kind: candidate.kind })
      if (text && identifiers && !mentionsPrivateSource(text, identifiers)) {
        writes.push({ candidate, target: { kind: 'team' }, text, widenedAs: text === candidate.content ? 'as_is' : 'obscured' })
        // Shared as it is, the team audience already holds the room's: no second copy.
        if (text === candidate.content) continue
      } else if (text) {
        refusedWidenings += 1
      }
    }
    writes.push(...planned.writes)
  }

  const embeddings = await embedWrites(config, origin, writes.map((write) => write.text))
  const captured: ConsolidatedRunMemory[] = []
  let duplicateCount = 0
  let documentUpdates = 0
  let repeatsUpdated = 0
  let supersededCount = 0
  let teamShared = 0

  for (const [index, write] of writes.entries()) {
    if (await appliedToAgentDocument(config.applyAgentPreference, write, { run, runId: payload.runId, teamId })) {
      documentUpdates += 1
      continue
    }
    const audience = audienceOf(write, run, teamId)
    const embedding = embeddings[index] ?? null
    const merge = await decideMemoryMerge(config.pool, {
      about: write.candidate.about,
      audienceId: audience.audienceId,
      audienceType: audience.audienceType,
      cardSlot: audience.cardSlot,
      embedding,
      embeddingModel: config.modelClient.embeddingModel,
      kind: write.candidate.kind,
      organizationId: run.organization_id,
      teamId,
    })
    if (merge.action === 'update') {
      await refreshRepeatedMemory(config.pool, {
        importance: write.candidate.importance,
        runId: payload.runId,
        thoughtId: merge.thoughtId,
      })
      repeatsUpdated += 1
      continue
    }

    const thought = await captureThought(
      {
        ...audience.capture,
        channelId: run.channel_id,
        content: write.text,
        embedding,
        importance: write.candidate.importance,
        memoryCategory: write.candidate.memoryCategory,
        memoryType: write.candidate.memoryType,
        metadata: memoryMetadata(write, audience, {
          admitAs: config.admitAs ?? null,
          run,
          runId: payload.runId,
          supersedes: merge.action === 'supersede' ? merge.thoughtId : null,
          taskId: payload.taskId,
        }),
        inferenceAttribution: origin,
        organizationId: run.organization_id,
        projectId: run.project_id ?? undefined,
        // The one answer already says what the memory is: no extraction call
        // per candidate (docs/plans/2026-10-02-memory-gating-and-learning.md →
        // "The budget").
        skipExtraction: true,
        // Stamped with the team the room is in — its project's, a home's
        // channel root included — never a home's hidden system team: that
        // team alone recalls it (`thoughtIdsInTeam`).
        teamId,
        threadId: run.thread_id,
      },
      config,
    )

    if (thought.isDuplicate) {
      duplicateCount += 1
    } else if (merge.action === 'supersede' && merge.thoughtId !== thought.id) {
      await supersedeMemory(config.pool, { supersededBy: thought.id, thoughtId: merge.thoughtId })
      supersededCount += 1
    }
    if (write.target.kind === 'team') teamShared += 1

    captured.push({
      memoryCategory: write.candidate.memoryCategory,
      memoryType: write.candidate.memoryType,
      thought,
    })
  }

  return {
    candidateCount: candidates.length,
    captured,
    classified: shared,
    documentUpdates,
    duplicateCount,
    refusedWidenings,
    repeatsUpdated,
    supersededCount,
    teamShared,
  }
}
