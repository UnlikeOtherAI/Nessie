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
  refreshRepeatedMemory,
  supersedeMemory,
  teamShareableText,
} from './consolidation-filing.js'
import { attachConsolidationDisclosureSources } from './consolidation-disclosure-sources.js'
import type { ConsolidationProgress, ObserveConsolidation } from './consolidation-progress.js'
import { parseAndVerifyMemoryConsolidationJobPayload } from './consolidation-origin.js'
import {
  audienceOf,
  embedWrites,
  isSharedAgent,
  memoryMetadata,
  planMemoryWrites,
  type MemoryWrite,
} from './consolidation-writes.js'
import type { PrivateConversationSource } from './disclosure-sources.js'
import { loadLearningCaptureEvidence } from './learning-evidence.js'
import {
  buildEpisodicCandidate,
  buildUnsuccessfulRunEpisode,
  loadUnsuccessfulRunFacts,
} from './run-episodes.js'

const DEFAULT_THREAD_TAIL_LIMIT = 12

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
  agent_visibility?: string | null
}

export type ConsolidationThreadMessage = {
  agent_id: string | null
  client_message_id?: string | null
  content: string
  edited_at?: Date | string | null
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
  /** An unsuccessful run's episode: how it ended and what it tried (`metadata.episode`). */
  episode?: {
    failureReason: string | null
    outcome: 'cancelled' | 'failed'
    toolCallIds: string[]
    toolNames: string[]
  }
}

/** Run statuses that file an episode without an extraction call. */
const UNSUCCESSFUL_RUN_STATUSES = new Set(['failed', 'cancelled'])

export type ConsolidateRunMemoriesInput = RunMemoryConsolidateJobPayload & {
  threadTailLimit?: number
}

export type ConsolidationConfig = CaptureConfig & {
  extractCandidates: ConsolidationCandidateExtractor
  /** Reserve this run once before inference. Persist its entire private batch before filing. */
  claimRun?: () => Promise<boolean>
  savePracticeBatch?: (messages: ConsolidationThreadMessage[],
    proposals: { candidate: ConsolidationMemoryCandidate; text: string }[]) => Promise<void>
  observe?: ObserveConsolidation
  /** The agent switch controls learned documents; ordinary facts and run episodes retain their existing policy. */
  learnedDocumentsEnabled?: boolean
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
  /** Repeats that refreshed the memory they repeat instead of adding one. */
  repeatsUpdated?: number
  supersededCount?: number
  skippedReason?: string
}

const boundedTailLimit = (requested: number | undefined): number => {
  if (requested === undefined || !Number.isFinite(requested) || requested < 1) {
    return DEFAULT_THREAD_TAIL_LIMIT
  }
  // The trigger and the reply each need a reserved place when both exist.
  return Math.min(DEFAULT_THREAD_TAIL_LIMIT, Math.max(2, Math.floor(requested)))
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
    const key = candidate.learning
      ? JSON.stringify([candidate.kind, candidate.learning.descriptor,
        candidate.learning.applicability, candidate.content])
      : normalizeConsolidationCandidateKey(candidate.content)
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
       agent.visibility::text AS agent_visibility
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
              client_message_id, metadata, edited_at, created_at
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

export const loadPracticeContext = async (input: ConsolidateRunMemoriesInput, config: CaptureConfig) => {
  const run = await loadRunContext(input, config)
  if (!run || run.agent_id !== input.source.agentId || run.thread_id !== input.source.threadId
    || run.channel_id !== input.source.channelId || run.organization_id !== input.source.organizationId
    || (run.owning_team_id ?? run.team_id) !== input.source.teamId) return null
  return { run, messages: await loadThreadTail(run, DEFAULT_THREAD_TAIL_LIMIT, config) }
}

export const consolidateRunMemories = async (
  input: ConsolidateRunMemoriesInput,
  config: ConsolidationConfig,
): Promise<ConsolidateRunMemoriesOutput> => {
  const skipped = (code: Extract<ConsolidationProgress, { stage: 'source' }>['code']): ConsolidateRunMemoriesOutput => {
    config.observe?.({ stage: 'source', code })
    return { candidateCount: 0, captured: [], duplicateCount: 0, skippedReason: code }
  }
  config.observe?.({ stage: 'source', code: 'reading' })
  const payload = parseAndVerifyMemoryConsolidationJobPayload(input)
  const { origin, source } = payload
  const run = await loadRunContext(payload, config)
  if (!run) {
    return skipped('missing_run')
  }

  const unsuccessful = UNSUCCESSFUL_RUN_STATUSES.has(run.run_status)
  if (run.run_status !== 'completed' && !unsuccessful) {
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

  // A delayed copy of the original job is not independent evidence after a person retires its memory.
  const forgotten = await config.pool.query(`SELECT id FROM thoughts
    WHERE organization_id = $1::uuid AND metadata->>'memory_source_forgotten' = 'true'
      AND (metadata->>'source_run_id' = $2 OR metadata->'memory_forgotten_run_ids' ? $2) LIMIT 1`, [run.organization_id, run.run_id])
  if (forgotten.rows.length) return skipped('memory_source_forgotten')

  const messages = await loadThreadTail(
    run,
    boundedTailLimit(input.threadTailLimit),
    config,
  )
  // A shared (team) agent's run is classified in the same one answer; a
  // private agent's memories all stay with its owner, so nothing is asked.
  const shared = isSharedAgent(run)
  const teamId = run.owning_team_id ?? run.team_id
  if (config.claimRun && !await config.claimRun()) return {
    candidateCount: 0, captured: [], duplicateCount: 0, skippedReason: 'already_consolidated',
  }
  const nominate = shared && !unsuccessful && config.learnedDocumentsEnabled === true && teamId === source.teamId
  const proposals: { candidate: ConsolidationMemoryCandidate; text: string }[] = []
  // A failed or cancelled run files only its deterministic episode: no
  // extraction call learns from it in this wave.
  const selected = unsuccessful
    ? [buildUnsuccessfulRunEpisode(run, messages, await loadUnsuccessfulRunFacts(config.pool, run))]
    : selectConsolidationCandidates(run, messages, await extractConsolidationCandidates({
      classify: shared,
      extract: config.extractCandidates,
      evidence: await loadLearningCaptureEvidence(config.pool, run.run_id),
      messages,
      observe: config.observe,
    }))
  const candidates = config.learnedDocumentsEnabled === false
    ? selected.filter(candidate => !candidate.learning) : selected
  if (config.observe) {
    const learnedCandidateCount = candidates.filter(candidate => candidate.learning).length
    if (config.learnedDocumentsEnabled === false && selected.some(candidate => candidate.learning)) {
      config.observe({ stage: 'admission', code: 'documents_disabled' })
    }
    config.observe({ stage: 'admission', code: 'complete', learnedCandidateCount })
  }
  const writes: MemoryWrite[] = []
  for (const candidate of candidates) {
    const planned = planMemoryWrites(candidate, messages)
    if (shared && candidate.classification && planned.widen && candidate.learning) {
      const text = teamShareableText({ ...candidate.classification, content: candidate.content, kind: candidate.kind })
      if (text) {
        proposals.push({ candidate, text })
        // The source document always keeps its original audience and disclosure basis.
        // No revision, review feedback or team receipt belongs in this copy.
        for (const write of planned.writes) write.privatePracticeSource = true
      }
    }
    writes.push(...planned.writes)
  }

  if (nominate) await config.savePracticeBatch?.(messages, proposals)
  if (config.observe) config.observe({ stage: 'save', code: 'started',
    learnedWrites: writes.filter(write => write.candidate.learning).length })
  const embeddings = await embedWrites(config, origin, writes.map((write) => write.text))
  const captured: ConsolidatedRunMemory[] = []
  let duplicateCount = 0
  let repeatsUpdated = 0
  let supersededCount = 0
  let learnedSaved = 0

  for (const [index, write] of writes.entries()) {
    const audience = audienceOf(write, run)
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
      supersedes: write.candidate.replaces ?? [],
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
    if (!thought.isDuplicate) for (const id of write.candidate.replaces ?? []) {
      if (id === thought.id || (merge.action === 'supersede' && id === merge.thoughtId)) continue
      const named = await decideMemoryMerge(config.pool, { about: write.candidate.about,
        audienceId: audience.audienceId, audienceType: audience.audienceType, cardSlot: null,
        embedding: null, embeddingModel: config.modelClient.embeddingModel, kind: write.candidate.kind,
        organizationId: run.organization_id, teamId, supersedes: [id] })
      if (named.action === 'supersede') {
        await supersedeMemory(config.pool, { supersededBy: thought.id, thoughtId: named.thoughtId })
        supersededCount += 1
      }
    }
    if (write.candidate.learning && !thought.isDuplicate) learnedSaved += 1

    captured.push({
      memoryCategory: write.candidate.memoryCategory,
      memoryType: write.candidate.memoryType,
      thought,
    })
  }

  config.observe?.({ stage: 'save', code: 'complete', learnedSaved })
  return {
    candidateCount: candidates.length,
    captured,
    classified: shared,
    documentUpdates: 0,
    duplicateCount,
    repeatsUpdated,
    supersededCount,
  }
}
