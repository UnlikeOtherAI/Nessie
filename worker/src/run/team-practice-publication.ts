import { computeFingerprint, getEmbedding, rememberRequestHash, type CaptureConfig,
  type ConsolidationThreadMessage } from '@nessie/memory'
import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'
import type { PrismaClient, TeamPracticeReview } from '@prisma/client'
import { practiceEvidence, practiceKind, practiceVersion, practiceEntry } from './team-practice-entry.js'
import { withPracticeSource } from './team-practice-source.js'

/** Decision, exact shared projection and any retirements commit as one operation. */
export const publishPractice = async (prisma: PrismaClient, payload: RunMemoryConsolidateJobPayload,
  config: CaptureConfig, messages: ConsolidationThreadMessage[], reviewed: TeamPracticeReview, admit: boolean) => {
  const { source: s } = payload
  const thought = await withPracticeSource(prisma, payload, messages, async tx => {
    const row = await tx.teamPracticeReview.findFirstOrThrow({ where: {
      id: reviewed.id, runId: payload.runId, agentId: s.agentId, requesterId: s.userId, teamId: s.teamId,
      slot: reviewed.slot, attempt: reviewed.attempt, kind: reviewed.kind, version: reviewed.version, decision: 'checking',
    } })
    const draft = practiceEntry.parse(row.draft)
    const kind = practiceKind.parse(row.kind)
    const evidence = practiceEvidence.parse(row.evidence)
    if (practiceVersion(draft) !== reviewed.version
      || rememberRequestHash(row.evidence) !== rememberRequestHash(reviewed.evidence)) {
      throw new Error('Practice changed during review.')
    }
    // A source may revise only a live practice actually recalled by this run.
    // An older delivery cannot replace a newer decision or resurrect a retired version.
    const previous = await tx.thought.findMany({ where: {
      id: { in: evidence.replaces }, organizationId: s.organizationId, teamId: s.teamId,
      audienceId: s.teamId, audienceType: 'team', privateToAgentId: null,
      metadata: { path: ['memory_origin'], equals: 'team_practice' }, deletedAt: null,
      recalls: { some: { runId: row.runId } },
    }, select: { id: true } })
    if (previous.length !== evidence.replaces.length) throw new Error('Stale practice revision.')
    const next = await tx.thought.create({ data: {
      organizationId: s.organizationId, teamId: s.teamId, ownerType: 'agent', ownerId: s.agentId,
      audienceType: 'team', audienceId: s.teamId, visibility: 'team', memoryCategory: 'fact', memoryType: 'procedural',
      content: draft.body, contentHash: computeFingerprint(draft.body),
      metadata: {
        memory_origin: 'team_practice', kind, examples: draft.examples,
        ...(admit ? { remember_admission: 'pending', remember_agent_id: s.agentId } : {}),
        learning: { kind, descriptor: draft.title, applicability: draft.applicability, state: 'candidate',
          provenance: 'inferred', uncertainty: 1, toolNames: [], supersedes: [],
          evidence: { runIds: [], toolCallIds: [] } },
      },
    } })
    await tx.thoughtAuditLog.create({ data: { thoughtId: next.id, action: 'created',
      actorType: 'agent', actorId: s.agentId } })
    for (const old of previous) {
      const changed = await tx.$executeRaw`UPDATE thoughts SET deleted_at = now(), updated_at = now(),
        metadata = metadata || jsonb_build_object('superseded_by', ${next.id}::text)
        WHERE id = ${old.id}::uuid AND deleted_at IS NULL`
      if (changed !== 1) throw new Error('Stale practice revision.')
    }
    await tx.teamPracticeReview.update({ where: { id: row.id, decision: 'checking' },
      data: { decision: 'share', thoughtId: next.id } })
    return next
  })
  // No vector request, even for similarity matching, before commit.
  if (!config.lexicalOnly) {
    const embedding = await getEmbedding(thought.content, config.modelClient, payload.origin).catch(() => null)
    if (embedding?.length) await prisma.$executeRaw`UPDATE thoughts
      SET embedding = ${JSON.stringify(embedding)}::vector, embedding_model = ${config.modelClient.embeddingModel},
        dims = ${embedding.length}
      WHERE id = ${thought.id}::uuid AND team_id = ${s.teamId}::uuid AND deleted_at IS NULL
        AND content = ${thought.content}`.catch(() => undefined)
  }
}
