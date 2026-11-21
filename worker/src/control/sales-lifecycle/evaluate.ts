import type { Prisma, PrismaClient } from '@prisma/client'
import { DEFAULT_SALES_STAGES, SalesStageListSchema } from '@nessie/schemas'
import { DecisionInputLimitError, serializeDecisionRequest, type DecisionModelClient } from '@nessie/runtime'
import { CommsSourceAuthorityError, findChannelResponder, prepareCommsAgentEndpointAuthority,
  readCommsEndpointAuthorityBinding, type CommsSourceAuthorityDeps } from '@nessie/team-admin'
import { captureClientsReplyBillingOrigin } from '../clients-reply-billing.js'
import { confirmedStage, SALES_MODEL, stageQuestion } from './decision.js'
import { SalesJob } from './queue.js'

type Tx = Prisma.TransactionClient
type Deps = { prisma: PrismaClient; decisionClient?: DecisionModelClient } & CommsSourceAuthorityDeps
type Evidence = { id: string; text: string }
type Dispatch = 'stale' | 'unavailable' | 'throttled' | { source: Evidence | null }
type Outcome = 'applied' | 'abstained' | 'unavailable' | 'stale' | 'retry' | 'throttled'

const relationship = (tx: Tx, job: SalesJob) => tx.salesRelationship.findFirst({
  where: { id: job.relationshipId, teamId: job.teamId, generation: job.generation,
    evaluateAfter: new Date(job.lease), team: { salesRulesVersion: job.rulesVersion } },
  select: { endpointId: true, address: true, stage: true,
    team: { select: { project: { select: { organizationId: true } }, salesStages: true } } },
})
type Relationship = NonNullable<Awaited<ReturnType<typeof relationship>>>

async function authority(prisma: PrismaClient, job: SalesJob, r: Relationship, deps: CommsSourceAuthorityDeps) {
  const scope = { endpointId: r.endpointId, teamId: job.teamId, organizationId: r.team.project.organizationId }
  const role = await findChannelResponder(prisma, r.endpointId)
  if (!role) return null
  const input = { ...scope, agentId: role.agentId, access: 'read' as const }
  const binding = await readCommsEndpointAuthorityBinding(prisma, input)
  if (!binding || binding.accessId !== role.accessId || binding.grantRevision !== role.questionRevision) return null
  const check = await prepareCommsAgentEndpointAuthority(prisma, { ...input, expectedBinding: binding }, deps)
  const origin = await captureClientsReplyBillingOrigin(prisma, { ...scope, grantorUserId: role.grantorUserId })
  if (!origin) return null
  return { check, binding, origin, scope }
}

// The previous mark is itself evidence. A single-endpoint classifier cannot use
// it if another endpoint contributed. Never fetch CRM fields, outbound drafts,
// notes, contact profiles, neighbouring streams or attachments.
async function oneEndpoint(tx: Tx, job: SalesJob, r: Relationship) {
  const [row] = await tx.$queryRaw<Array<{ allowed: boolean }>>`
    SELECT EXISTS (SELECT 1 FROM sales_relationship_sources WHERE relationship_id = ${job.relationshipId}::uuid
      AND endpoint_id = ${r.endpointId}::uuid AND address = ${r.address})
      AND NOT EXISTS (SELECT 1 FROM sales_relationship_sources WHERE relationship_id = ${job.relationshipId}::uuid
        AND endpoint_id <> ${r.endpointId}::uuid)
      AND NOT EXISTS (SELECT 1 FROM sales_relationship_evidence_endpoints
        WHERE relationship_id = ${job.relationshipId}::uuid AND endpoint_id <> ${r.endpointId}::uuid) AS allowed`
  return row?.allowed === true
}

async function readEvidence(tx: Tx, job: SalesJob, r: Relationship): Promise<Evidence | null> {
  const [row] = await tx.$queryRaw<Evidence[]>`
    SELECT m.id, left(m.body, 1000) AS text FROM sales_classification_sources src
    JOIN comms_messages m ON m.id = src.message_id
    JOIN comms_streams s ON s.id = m.stream_id AND s.sales_relationship_id = src.relationship_id
    JOIN comms_endpoints e ON e.id = s.endpoint_id
    JOIN comms_conversations c ON c.id = m.conversation_id AND c.organization_id = e.organization_id
    WHERE src.relationship_id = ${job.relationshipId}::uuid AND src.generation = ${job.generation}
      AND e.id = ${r.endpointId}::uuid AND e.team_id = ${job.teamId}::uuid
      AND e.organization_id = ${r.team.project.organizationId}::uuid AND e.status <> 'disconnected'
      AND lower(trim(s.customer_address)) = ${r.address} AND NOT s.mail_automation_excluded
      AND m.sales_inbound_kind = 'customer' AND m.sales_participant = ${r.address}
      AND m.kind = 'inbound' AND m.provider_message_id IS NOT NULL AND m.provider_deleted_at IS NULL
      AND m.imported_at IS NULL AND m.no_reply_needed_at IS NULL AND NOT c.awaiting_first_reply
      AND EXISTS (SELECT 1 FROM comms_conversation_streams l WHERE l.conversation_id = c.id AND l.stream_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM comms_conversation_streams l JOIN comms_streams other ON other.id = l.stream_id
        WHERE l.conversation_id = c.id AND other.endpoint_id <> e.id)`
  return row ?? null
}

const lockRelationship = async (tx: Tx, job: SalesJob) => {
  await tx.$queryRaw`SELECT id FROM teams WHERE id = ${job.teamId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM sales_relationships WHERE id = ${job.relationshipId}::uuid FOR UPDATE`
  return relationship(tx, job)
}

export async function executeSalesClassification(
  deps: Deps, payload: unknown, attemptId: string, signal?: AbortSignal,
) {
  const job = SalesJob.parse(payload)
  const { prisma } = deps
  const r = await relationship(prisma, job)
  if (!r) return
  // Use the queue id as both the attempt reference and the paid request
  // reference. A redelivered job cannot dispatch a second request.
  const claimed = await prisma.$executeRaw`INSERT INTO sales_classification_attempts
    (id, team_id, relationship_id, generation, rules_version, queued_at)
    SELECT ${attemptId}::uuid, team_id, id, generation, ${job.rulesVersion}, ${new Date(job.queuedAt)}
    FROM sales_relationships WHERE id = ${job.relationshipId}::uuid AND generation = ${job.generation}
      AND team_id = ${job.teamId}::uuid ON CONFLICT (id) DO NOTHING`
  if (!claimed) return
  await prisma.$executeRaw`UPDATE sales_classification_attempts SET outcome = 'recovered', completed_at = now()
    WHERE relationship_id = ${job.relationshipId}::uuid AND id <> ${attemptId}::uuid
      AND completed_at IS NULL AND started_at < now() - interval '2 minutes'`

  let source: Evidence | null = null
  let proposed: string | null = null
  let prepared: Awaited<ReturnType<typeof authority>> = null
  let outcome: Outcome = 'unavailable'
  try {
    prepared = deps.decisionClient ? await authority(prisma, job, r, deps) : null
    const admission = prepared
    if (deps.decisionClient && admission) {
      const dispatch: Dispatch = await prisma.$transaction(async (tx: Tx): Promise<Dispatch> => {
        // Serialize a team's rolling allowance across replicas. Only calls
        // about to leave the worker consume a slot.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'sales-jev:' + job.teamId}))`
        const current = await lockRelationship(tx, job)
        if (!current || current.endpointId !== r.endpointId || current.stage !== r.stage || current.address !== r.address) return 'stale'
        if (!await admission.check(tx) || !await oneEndpoint(tx, job, r)) return 'unavailable'
        const [budget] = await tx.$queryRaw<Array<{ spent: boolean }>>`
          SELECT count(*) >= 12 AS spent FROM sales_classification_attempts
          WHERE team_id = ${job.teamId}::uuid AND dispatched_at > now() - interval '1 minute'`
        if (budget?.spent) return 'throttled'
        source = await readEvidence(tx, job, r)
        await tx.$executeRaw`UPDATE sales_classification_attempts SET dispatched_at = now(), model = ${SALES_MODEL},
          evidence_message_id = ${source?.id ?? null}::uuid WHERE id = ${attemptId}::uuid`
        return { source }
      })
      if (typeof dispatch === 'string') outcome = dispatch
      else {
        const question = stageQuestion(SalesStageListSchema.parse(r.team.salesStages ?? DEFAULT_SALES_STAGES))
        const state = { currentStage: r.stage, rulesVersion: job.rulesVersion,
          customerMessage: dispatch.source?.text ?? null }
        serializeDecisionRequest(SALES_MODEL, state, { stage: question })
        const answers = await deps.decisionClient.evaluate({ state, questions: { stage: question }, timeoutMs: 8_000,
          signal, usage: { organizationId: admission.scope.organizationId, teamId: job.teamId,
            agentId: admission.binding.agentId, actorType: 'agent',
            actorId: admission.binding.agentId, userId: admission.origin.userId,
            uoaIdentity: admission.origin.uoaIdentity,
            requestId: attemptId, systemComponent: 'sales-lifecycle' } })
        proposed = confirmedStage(question, answers.stage, Boolean(dispatch.source?.text.trim()))
        outcome = proposed ? 'applied' : 'abstained'
      }
    }
  } catch (error) {
    const status = error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : null
    outcome = error instanceof DecisionInputLimitError || (error instanceof CommsSourceAuthorityError && error.status === 'denied')
      || status === 401 || status === 402 || status === 403 ? 'unavailable' : 'retry'
  }
  // A paid call never holds an intake lock. Re-admit the captured endpoint
  // binding and payer after the network trip, before consuming the result.
  let fresh: typeof prepared = null
  if (outcome === 'applied') {
    try { fresh = await authority(prisma, job, r, deps) } catch { outcome = 'retry' }
  }
  await prisma.$transaction(async (tx: Tx) => {
    const current = await lockRelationship(tx, job)
    if (!current || current.stage !== r.stage || current.address !== r.address || current.endpointId !== r.endpointId) outcome = 'stale'
    if (outcome === 'applied') {
      await tx.$executeRaw`UPDATE sales_relationships SET stage_confirmed = true WHERE id = ${job.relationshipId}::uuid`
      if (!fresh || !prepared || JSON.stringify(fresh.binding) !== JSON.stringify(prepared.binding)
        || JSON.stringify(fresh.origin) !== JSON.stringify(prepared.origin) || !await fresh.check(tx)
        || !await oneEndpoint(tx, job, r)) outcome = 'unavailable'
      else if (JSON.stringify(await readEvidence(tx, job, r)) !== JSON.stringify(source)) outcome = 'retry'
    }
    await tx.$executeRaw`UPDATE sales_classification_attempts SET outcome = ${outcome}, completed_at = now()
      WHERE id = ${attemptId}::uuid AND completed_at IS NULL`
    if (outcome === 'stale') return
    if (outcome === 'retry' || outcome === 'throttled') {
      const [history] = await tx.$queryRaw<Array<{ retries: number }>>`
        SELECT count(*)::int AS retries FROM sales_classification_attempts WHERE relationship_id = ${job.relationshipId}::uuid
          AND generation = ${job.generation} AND rules_version = ${job.rulesVersion} AND outcome = 'retry'`
      const delay = outcome === 'throttled' ? 60_000 : 5_000 * 2 ** Math.min(history?.retries ?? 1, 9)
      await tx.salesRelationship.update({ where: { id: job.relationshipId },
        data: { evaluateAfter: new Date(Date.now() + delay) } })
      return
    }
    if (outcome === 'applied') {
      await tx.$executeRaw`INSERT INTO sales_relationship_evidence_endpoints (relationship_id, endpoint_id)
        VALUES (${job.relationshipId}::uuid, ${r.endpointId}::uuid) ON CONFLICT DO NOTHING`
      await tx.$executeRaw`UPDATE sales_classification_sources SET generation = generation + 1
        WHERE relationship_id = ${job.relationshipId}::uuid AND generation = ${job.generation}`
    }
    await tx.salesRelationship.update({ where: { id: job.relationshipId }, data: {
      ...(outcome === 'applied' && proposed ? { stage: proposed, generation: { increment: 1 } } : {}),
      evaluatedGeneration: outcome === 'applied' ? job.generation + 1 : job.generation,
      evaluatedRulesVersion: job.rulesVersion, evaluateAfter: null,
    } })
  }, { isolationLevel: 'Serializable' })
}
