import { randomUUID } from 'node:crypto'

import {
  memoryLearnGrant,
  rememberContentHash,
  rememberRequestHash,
  RememberRequestError,
  thoughtRecordId,
  type RememberPerson,
  learningMetadataOf,
  learningManifest,
  mirrorRememberLearningState,
} from '@nessie/memory'
import type { RememberCohort, RememberEvidence, RememberRole, UoaSessionIdentity } from '@nessie/schemas'
import type { Pool } from 'pg'

import type { LearnedMemoryService } from './learned-memory.js'

/**
 * Admission: what a run's consolidation filed, handed to the memory service
 * through the step-6 client, as the person who asked, after the run — never
 * on the reply path (docs/standards/agent-memories.md → "Learned recall and
 * admission"). The Nessie thought stays the record either way: a failed
 * admission leaves it waiting, and the agent's next run tries again.
 */

/** How many waiting memories one run's admission hands over. */
const ADMISSION_BATCH = 20
/** After this many refusals a memory stops being offered; it stays Nessie's own. */
const MAX_ADMISSION_ATTEMPTS = 5

/**
 * The memory service, not this memory, failed: it did not answer, the two
 * services are not paired, or the person's sign-in could not be used. The
 * memory keeps its attempts and waits for the next run — an outage or an
 * operator's fault must never cost what an agent learned.
 */
const serviceFault = (error: unknown): boolean =>
  error instanceof RememberRequestError && error.failure !== 'refused'

type WaitingThought = {
  audience_id: string
  audience_type: string
  content: string
  id: string
  metadata: Record<string, unknown>
  team_id: string
  approved_version?: string | null
}

const ROLE_FOR_KIND: Record<string, RememberRole> = {
  decision: 'knowledge',
  example: 'example',
  experience: 'experience',
  knowledge: 'knowledge',
  preference: 'preference',
  procedure: 'procedure',
  template: 'template',
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/**
 * The cohort a filed memory belongs to in the memory service: the person's
 * own for a memory kept for them (and only when they are the person asking —
 * nobody's preference is admitted under another's delegation), the agent's
 * for its team otherwise. A card slot follows the person across the team, so
 * it carries no agent.
 */
const cohortOf = (
  thought: WaitingThought,
  input: { agentId: string; askerUserId: string; identity: UoaSessionIdentity },
): RememberCohort | null => {
  if (thought.audience_type === 'user') {
    if (thought.audience_id !== input.askerUserId) return null
    return {
      agentId: typeof thought.metadata['card_slot'] === 'string' ? null : input.agentId,
      organizationId: input.identity.organizationId,
      scope: 'personal',
      subject: input.identity.subject,
      teamId: input.identity.teamId,
    }
  }
  return {
    agentId: input.agentId,
    organizationId: input.identity.organizationId,
    scope: 'shared',
    subject: null,
    teamId: input.identity.teamId,
  }
}

/** The admission request for one filed memory: its sources by `scopeKey`, its card slot, its exact text. */
export const admissionFor = (
  thought: WaitingThought,
  input: { agentId: string; askerUserId: string; identity: UoaSessionIdentity; runId: string; teamId: string },
): {
  body: Record<string, unknown>
  cohort: RememberCohort
  fence: { cohort: RememberCohort; epoch: number; reviewId: string; window: Record<string, unknown> }
  grantId: string
} | null => {
  const cohort = cohortOf(thought, input)
  const role = ROLE_FOR_KIND[String(thought.metadata['kind'] ?? 'knowledge')] ?? 'knowledge'
  const messageIds = stringList(thought.metadata['source_message_ids'])
  const threadId = typeof thought.metadata['source_thread_id'] === 'string' ? thought.metadata['source_thread_id'] : thought.id
  if (!cohort || thought.team_id !== input.teamId) return null
  const store = thought.metadata['store']
  const seed = thought.metadata['memory_origin'] === 'agent_store_install'
    && store !== null && typeof store === 'object' && !Array.isArray(store)
    ? store as Record<string, unknown> : null
  const seedItem = seed && typeof seed['itemId'] === 'string' ? seed['itemId'] : null
  const seedVersion = seed && typeof seed['versionId'] === 'string' ? seed['versionId'] : null
  const learning = learningMetadataOf(thought.metadata)
  const practice = thought.audience_type === 'team' && thought.audience_id === input.teamId
    && thought.metadata['memory_origin'] === 'team_practice' && learning && learning.kind === role
    && thought.approved_version === rememberRequestHash({ title: learning.descriptor,
      applicability: learning.applicability,
      body: thought.content, examples: thought.metadata['examples'] })
  if (thought.audience_type === 'team' && !seed && !practice) return null
  if (!practice && messageIds.length === 0 && (!seedItem || !seedVersion)) return null
  // Where it was learned, by reference: the place its audience names.
  const scopeKey = `${thought.audience_type}:${thought.audience_id}`
  const evidence: RememberEvidence[] = practice ? [{
    relation: 'supports', source: { epoch: 1, id: thought.id, kind: 'artifact', revision: '1', rootId: thought.id, scopeKey },
  }] : messageIds.length === 0 ? [{
    relation: 'supports' as const,
    source: { epoch: 1, id: seedItem as string, kind: 'artifact' as const, revision: '1',
      rootId: seedVersion as string, scopeKey },
  }] : messageIds.slice(0, 100).map((id) => ({
    relation: 'supports' as const,
    source: { epoch: 1, id, kind: 'message' as const, revision: '1', rootId: threadId, scopeKey },
  }))
  const markdownHash = rememberContentHash(thought.content)
  const reviewId = `learn:${thought.id}:${randomUUID()}`
  const window = {
    afterSequence: 0,
    manifestHash: rememberRequestHash({ markdownHash, thoughtId: thought.id }),
    policyVersion: 'consolidation-v1',
    streamId: practice ? `practice:${thought.id}` : `consolidation:${input.runId}`,
    throughSequence: 1,
  }
  const cardSlot = typeof thought.metadata['card_slot'] === 'string' ? thought.metadata['card_slot'] : null
  const about = typeof thought.metadata['about'] === 'string' ? thought.metadata['about'] : null
  // Tool-call records do not yet carry a trusted effect classification. Unknown effects cannot earn auto-promotion.
  const risk = practice || learning?.toolNames.length ? 'consequential_write' : 'read_only'
  if (learning && !practice) {
    for (const id of learning.evidence.runIds) evidence.push({ relation: 'supports',
      source: { epoch: 1, id, kind: 'run_event', revision: '1', rootId: id, scopeKey } })
    for (const id of learning.evidence.toolCallIds) evidence.push({ relation: 'supports',
      source: { epoch: 1, id, kind: 'tool_call', revision: '1', rootId: learning.evidence.runIds[0]!, scopeKey } })
  }
  return {
    body: {
      cohort,
      epoch: 1,
      // The same memory admitted again is the same admission.
      idempotencyKey: thoughtRecordId(thought.id),
      proposal: {
        applicability: learning?.applicability ?? (about ? `About ${about}.` : 'When it is relevant.'),
        ...(cardSlot ? { cardSlot } : {}),
        descriptor: learning?.descriptor ?? thought.content.slice(0, 2000),
        evidence,
        expectedRevisionId: null,
        manifest: learning ? learningManifest(learning) : null,
        markdown: thought.content,
        recordId: thoughtRecordId(thought.id),
        revalidateAfter: null,
        risk,
        role,
      },
      reviewId,
      sources: evidence,
      window,
    },
    cohort,
    fence: { cohort, epoch: 1, reviewId, window },
    grantId: memoryLearnGrant({ markdownHash, risk, role }),
  }
}

const markThought = async (pool: Pool, thoughtId: string, patch: Record<string, unknown>): Promise<void> => {
  await pool.query(
    `UPDATE thoughts SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb, updated_at = now()
      WHERE id = $1::uuid AND deleted_at IS NULL`,
    [thoughtId, JSON.stringify(patch)],
  )
}

/**
 * Admit an agent's waiting memories in its team: this run's, and any an
 * earlier admission of the same person's could not hand over — a memory is
 * only ever admitted under the delegation of the person whose run filed it.
 * A fault of the service stops the batch until the next run and counts
 * against nothing; a refusal of the memory itself counts against it, and after
 * a few it stays Nessie's own.
 */
export const admitWaitingMemories = async (
  service: LearnedMemoryService,
  pool: Pool,
  input: {
    agentId: string
    askerUserId: string
    identity: UoaSessionIdentity
    person: RememberPerson
    practiceOnly?: boolean
    runId: string
    teamId: string
  },
): Promise<{ admitted: number; failed: number; skipped: number }> => {
  const waiting = (await pool.query(
    `SELECT t.id, content, audience_type::text AS audience_type, audience_id, t.team_id, metadata,
       review.version AS approved_version
     FROM thoughts t LEFT JOIN team_practice_reviews review ON review.thought_id = t.id
       AND review.team_id = t.team_id AND review.agent_id::text = $2 AND review.decision = 'share'
     WHERE t.team_id = $1::uuid AND deleted_at IS NULL
       AND metadata->>'remember_admission' = 'pending' AND metadata->>'remember_agent_id' = $2
       AND (metadata->>'remember_asker_id' = $3 OR review.requester_id::text = $3)
       AND ($4::boolean IS NULL OR ($4 AND review.run_id = $5::uuid)
         OR (NOT $4 AND review.run_id IS DISTINCT FROM $5::uuid))
     ORDER BY t.created_at
     LIMIT ${ADMISSION_BATCH}`,
    [input.teamId, input.agentId, input.askerUserId, input.practiceOnly ?? null, input.runId],
  )).rows as WaitingThought[]
  let admitted = 0
  let failed = 0
  let skipped = 0
  for (const thought of waiting) {
    const admission = admissionFor(thought, input)
    if (!admission) {
      await markThought(pool, thought.id, { remember_admission: 'not_admissible' })
      skipped += 1
      continue
    }
    try {
      await service.client.fence({ ...admission.fence, expiresAt: Date.now() + 60_000 })
      const receipt = await service.client.human('admit', admission.body, { ...input.person, grantId: admission.grantId })
      await markThought(pool, thought.id, { remember_admission: 'admitted', remember_revision_id: receipt.revisionId })
      if (receipt.revisionId && learningMetadataOf(thought.metadata)) {
        const current = await service.client.human('materialise', {
          revisionId: receipt.revisionId, mode: 'inspection', maxTokens: 1_000_000,
        }, input.person)
        if (current.status !== 'materialised') throw new Error('The admitted lifecycle could not be read.')
        await mirrorRememberLearningState(pool, { thoughtId: thought.id, revisionId: receipt.revisionId,
          state: current.revision.state, stateReason: current.revision.stateReason ?? null,
          stateAt: current.revision.stateAt ?? current.revision.createdAt })
      }
      admitted += 1
    } catch (error) {
      failed += 1
      // Down, unreachable or not paired: this memory and the rest wait for the next run.
      if (serviceFault(error)) break
      const attempts = Number(thought.metadata['remember_attempts'] ?? 0) + 1
      await markThought(pool, thought.id, {
        remember_attempts: attempts,
        ...(attempts >= MAX_ADMISSION_ATTEMPTS ? { remember_admission: 'failed' } : {}),
      })
      // An unexpected failure is not a verdict on the memories behind it either.
      if (!(error instanceof RememberRequestError)) break
    }
  }
  return { admitted, failed, skipped }
}
