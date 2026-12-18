import type { Pool, PoolClient } from 'pg'
import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'
import type { ConsolidatedRunMemory, ConsolidationConfig, ConsolidationRunContext } from './consolidate.js'
import { captureThought } from './capture.js'
import { audienceOf, memoryMetadata, type MemoryWrite } from './consolidation-writes.js'
import { decideMemoryMerge, mergeFromCheck, refreshRepeatedMemory, supersedeMemory } from './consolidation-filing.js'
import type { SaveCheck } from './save-check.js'
import { auditSaveCheck } from './thought-audit.js'

export const fileConsolidation = async ({ checks, config, db, embeddings, writes, payload, run, teamId }: {
  /** What Jev made of each write beside the memories already held (`checkConsolidationWrites`). */
  checks: readonly (SaveCheck | null)[]
  config: ConsolidationConfig; db: Pool | PoolClient; embeddings: (number[] | null)[]
  writes: MemoryWrite[]; payload: RunMemoryConsolidateJobPayload; run: ConsolidationRunContext; teamId: string
}) => {
  const { origin } = payload
  config.observe?.({ stage: 'save', code: 'started', learnedWrites: writes.filter(w => w.candidate.learning).length })
  const captured: ConsolidatedRunMemory[] = []
  let duplicateCount = 0
  let repeatsUpdated = 0
  let supersededCount = 0
  let learnedSaved = 0

  for (const [index, write] of writes.entries()) {
    const audience = audienceOf(write, run)
    const embedding = embeddings[index] ?? null
    const check = checks[index] ?? null
    const embeddingModel = config.modelClient.embeddingModel
    const checked = async (outcome: 'held' | 'new' | 'replaced', thoughtId: string) => {
      if (check) await auditSaveCheck(db, { agentId: run.agent_id, outcome, runId: payload.runId, thoughtId,
        verdict: check.verdict })
    }
    const merge = await mergeFromCheck(db, check, { embedding, embeddingModel }) ?? await decideMemoryMerge(db, {
      about: write.candidate.about,
      agentId: run.agent_id,
      apart: check?.separate ?? [],
      audienceId: audience.audienceId,
      audienceType: audience.audienceType,
      cardSlot: audience.cardSlot,
      channelId: run.channel_id,
      embedding,
      embeddingModel,
      kind: write.candidate.kind,
      organizationId: run.organization_id,
      subjectUserId: write.subjectUserId ?? null,
      supersedes: write.candidate.replaces ?? [],
      teamId,
    })
    if (merge.action === 'update') {
      await refreshRepeatedMemory(db, {
        importance: write.candidate.importance,
        runId: payload.runId,
        thoughtId: merge.thoughtId,
      })
      await checked('held', merge.thoughtId)
      repeatsUpdated += 1
      continue
    }

    const thought = await captureThought(
      {
        ...audience.capture,
        agentId: run.agent_id,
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
      config, db,
    )
    await checked(thought.isDuplicate ? 'held' : merge.action === 'supersede' ? 'replaced' : 'new', thought.id)

    if (thought.isDuplicate) {
      duplicateCount += 1
    } else if (merge.action === 'supersede' && merge.thoughtId !== thought.id) {
      await supersedeMemory(db, { supersededBy: thought.id, thoughtId: merge.thoughtId })
      supersededCount += 1
    }
    if (!thought.isDuplicate) for (const id of write.candidate.replaces ?? []) {
      if (id === thought.id || (merge.action === 'supersede' && id === merge.thoughtId)) continue
      const named = await decideMemoryMerge(db, { about: write.candidate.about,
        agentId: run.agent_id, audienceId: audience.audienceId, audienceType: audience.audienceType, cardSlot: null,
        channelId: run.channel_id, embedding: null, embeddingModel, kind: write.candidate.kind,
        organizationId: run.organization_id, teamId, supersedes: [id] })
      if (named.action === 'supersede') {
        await supersedeMemory(db, { supersededBy: thought.id, thoughtId: named.thoughtId })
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
    candidateCount: writes.length,
    captured,
    documentUpdates: 0,
    duplicateCount,
    repeatsUpdated,
    supersededCount,
  }
}
