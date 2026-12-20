import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { ContextDurabilityError, readContextEvidence, readContextView,
  type ContextSourceReceipt, type EvidenceInvestigationReader } from './context-state-store.js'
import { admitContextPredecessor } from './context-predecessor-admission.js'
import { listContextEvidencePage } from './context-evidence-directory.js'
import type { ContextScope } from '@deep/agent'

/** Physical continuations retain only their persisted predecessor chain, never root-budget peers. */
const evidenceScopes = async (prisma: PrismaClient, runId: string, contextKey: string, scope: ContextScope) => {
  const locations = [{ runId, contextKey }]
  const current = await prisma.run.findFirstOrThrow({ where: { id: runId,
    thread: { channel: channelInTeamWhere(scope.team, null) } }, select: {
    continuationOfRunId: true, restartOfRunId: true, goalBudgetRootRunId: true, delegationRootRunId: true,
  } })
  if (contextKey !== 'root') return locations
  const rootId = current.goalBudgetRootRunId ?? current.delegationRootRunId ?? runId
  const seen = new Set([runId])
  let parentId = current.continuationOfRunId ?? current.restartOfRunId
  while (parentId) {
    if (seen.has(parentId)) throw new ContextDurabilityError('Context predecessor lineage contains a cycle')
    seen.add(parentId)
    const parent = await prisma.run.findFirstOrThrow({ where: { id: parentId,
      thread: { channel: channelInTeamWhere(scope.team, null) } }, select: {
      continuationOfRunId: true, restartOfRunId: true, goalBudgetRootRunId: true, delegationRootRunId: true,
    } })
    const admitted = await readContextView(prisma, parentId)
    if (!admitted || admitted.manifest.scope.team !== scope.team
      || (parent.goalBudgetRootRunId ?? parent.delegationRootRunId ?? parentId) !== rootId) {
      throw new ContextDurabilityError('Predecessor evidence belongs to another admitted actor, team or root')
    }
    await admitContextPredecessor({ prisma, sourceRunId: parentId,
      successorRunId: locations.at(-1)!.runId, scope, view: admitted })
    locations.push({ runId: parentId, contextKey: 'root' })
    parentId = parent.continuationOfRunId ?? parent.restartOfRunId
  }
  return locations
}

type Input = { prisma: PrismaClient; runId: string; contextKey: string; scope: ContextScope;
  authorizeInvestigations?: EvidenceInvestigationReader
  authorize: (receipts: ContextSourceReceipt[]) => Promise<void> }

/** Return the validated physical origin alongside its immutable payload for nested receipt resolution. */
export const readInheritedContextEvidenceEnvelope = async (input: Input & { evidenceId: string }) => {
  const locations = await evidenceScopes(input.prisma, input.runId, input.contextKey, input.scope)
  const row = await input.prisma.runContextEvidence.findFirst({ where: { id: input.evidenceId, OR: locations },
    select: { runId: true, contextKey: true } })
  if (!row) throw new ContextDurabilityError('Evidence is absent from this admitted predecessor lineage')
  const evidence = await readContextEvidence({ prisma: input.prisma, ...row,
    evidenceId: input.evidenceId, authorizeInvestigations: input.authorizeInvestigations, authorize: input.authorize })
  return { ...row, evidence }
}

export const readInheritedContextEvidence = async (input: Input & { evidenceId: string }) =>
  (await readInheritedContextEvidenceEnvelope(input)).evidence

export const listInheritedContextEvidence = async (input: Input & { cursor?: string; limit: number }) => {
  const locations = await evidenceScopes(input.prisma, input.runId, input.contextKey, input.scope)
  return listContextEvidencePage({ ...input, where: { OR: locations } })
}
