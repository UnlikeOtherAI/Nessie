import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { channelInTeamWhere } from '@nessie/db'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import { revalidateCompletedDelegationResult } from '../delegation/dispatch.js'
import { assertDelegationLineageReadable, delegationLineage } from '../delegation/records.js'
import { ContextDurabilityError, readContextEvidence, type ContextSourceReceipt } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'

/** A parent can expand only exact platform references from its own returned assignment. */
type ReturnedEvidenceInput = {
  deps: ExecutionDependencies; payload: RunExecuteJobPayload; context: RunContext;
  assignmentId: string;
  authorize: (receipts: ContextSourceReceipt[]) => Promise<void>
}

const returnedScope = async (input: ReturnedEvidenceInput) => {
  const { deps, payload, context } = input
  const assignment = await deps.prisma.agentDelegation.findUnique({ where: { id: input.assignmentId } })
  const rootId = context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id
  if (!assignment || !assignment.workerAssignment || !assignment.workerResult || !assignment.deliveredAt
    || assignment.organizationId !== payload.actorContext.tenant.organizationId
    || assignment.rootRunId !== rootId || assignment.coordinatorAgentId !== context.agent.id
    || context.run.delegationInvocationId) throw new ContextDurabilityError('Returned worker evidence is unavailable')
  const original = AuthorizedActionContextSchema.parse(assignment.actorContext)
  const requestingUser = effectiveUserIdOfActor(original)
  if (!requestingUser || requestingUser !== effectiveUserIdOfActor(payload.actorContext)
    || !original.tenant.teamId || original.tenant.teamId !== payload.actorContext.tenant.teamId) {
    throw new ContextDurabilityError('Returned worker evidence principal or selected team changed')
  }
  const receipt = assignment.workerResult as { provenance?: { runId?: string } }
  if (!receipt.provenance?.runId || receipt.provenance.runId !== assignment.targetRunId) {
    throw new ContextDurabilityError('Returned worker evidence has no exact physical run scope')
  }
  await revalidateCompletedDelegationResult(deps.prisma, assignment)
  await assertDelegationLineageReadable(deps.prisma, assignment, delegationLineage(assignment, true))
  const runs = await deps.prisma.run.findMany({ where: { delegationInvocationId: assignment.id,
    thread: { channel: channelInTeamWhere(original.tenant.teamId) } }, select: { id: true } })
  if (!runs.some(run => run.id === receipt.provenance!.runId)) {
    throw new ContextDurabilityError('Returned worker evidence is unavailable in the selected team')
  }
  return { runIds: runs.map(run => run.id), contextKey: 'root' }
}

export const readReturnedWorkerEvidence = async (input: ReturnedEvidenceInput & {
  evidenceId: string
}): Promise<unknown> => {
  const scope = await returnedScope(input)
  const row = await input.deps.prisma.runContextEvidence.findFirst({
    where: { id: input.evidenceId, runId: { in: scope.runIds }, contextKey: scope.contextKey },
    select: { runId: true } })
  if (!row) throw new ContextDurabilityError('Evidence is absent from this assignment')
  return readContextEvidence({ prisma: input.deps.prisma, runId: row.runId, contextKey: scope.contextKey,
    evidenceId: input.evidenceId, authorize: input.authorize })
}

/** A finite directory preserves access to originals omitted from the compact sixteen-reference hint. */
export const listReturnedWorkerEvidence = async (input: ReturnedEvidenceInput & {
  cursor?: string; limit?: number
}) => {
  const scope = await returnedScope(input)
  const where = { runId: { in: scope.runIds }, contextKey: scope.contextKey }
  const limit = z.number().int().min(1).max(16).parse(input.limit ?? 16)
  if (input.cursor && !await input.deps.prisma.runContextEvidence.findFirst({
    where: { id: input.cursor, ...where }, select: { id: true } })) {
    throw new ContextDurabilityError('Evidence directory cursor is outside this returned assignment')
  }
  const rows = await input.deps.prisma.runContextEvidence.findMany({
    where: { ...where, ...(input.cursor ? { id: { gt: input.cursor } } : {}) },
    orderBy: { id: 'asc' }, take: limit + 1, select: { id: true, runId: true } })
  const page = rows.slice(0, limit)
  for (const row of page) await readContextEvidence({ prisma: input.deps.prisma, runId: row.runId,
    contextKey: scope.contextKey, evidenceId: row.id, authorize: input.authorize })
  return { ...scope, refs: page.map(row => row.id),
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    count: await input.deps.prisma.runContextEvidence.count({ where }) }
}
