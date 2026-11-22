import type { ContextBlock } from '@deep/agent'
import { InvestigationReceiptsSchema, type InvestigationReceipt, type RunExecuteJobPayload } from '@nessie/schemas'
import { InvestigationReplayError, investigationReceipts, mergeInvestigationCitations,
  resolveInvestigationCitations, sameInvestigation } from './investigation-receipts.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import type { StoredContextView } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'

export type BlockInvestigations = {
  revision: number
  receipts: InvestigationReceipt[]
  inherited: string[]
  blocks: Record<string, string[]>
}

export const mergeStoredInvestigations = (sets: readonly unknown[]): InvestigationReceipt[] => {
  const byId = new Map<string, InvestigationReceipt>()
  for (const set of sets) {
    const parsed = InvestigationReceiptsSchema.safeParse(set)
    if (!parsed.success) throw new InvestigationReplayError()
    for (const receipt of parsed.data) {
      const prior = byId.get(receipt.questionId)
      if (prior && !sameInvestigation(receipt, prior)) throw new InvestigationReplayError()
      byId.set(receipt.questionId, receipt)
    }
  }
  const union = InvestigationReceiptsSchema.safeParse([...byId.values()])
  if (!union.success) throw new InvestigationReplayError()
  return union.data
}

const checkedIndex = (state: StoredContextView) => {
  const index = state.investigations
  if (!index || index.revision !== state.manifest.revision || !Array.isArray(index.inherited) || !index.blocks
    || typeof index.blocks !== 'object' || Array.isArray(index.blocks)) throw new InvestigationReplayError()
  return index
}

/** Every admitted read can influence the final output even after a managed edit drops the source block. */
export const investigationsForRun = (state: StoredContextView) =>
  mergeStoredInvestigations([checkedIndex(state).receipts])

export const inheritedInvestigationsForRun = (state: StoredContextView) => {
  const index = checkedIndex(state)
  const receipts = investigationsForRun(state)
  if (index.inherited.some(id => !receipts.some(r => r.questionId === id))) {
    throw new InvestigationReplayError()
  }
  return receipts.filter(r => index.inherited.includes(r.questionId))
}

export const assertSnapshotIncludesView = (state: StoredContextView, snapshot: unknown) => {
  const receipts = mergeStoredInvestigations([snapshot])
  if (investigationsForRun(state).some(r => !receipts.some(s => sameInvestigation(s, r)))) {
    throw new InvestigationReplayError()
  }
}

export const blockInvestigationMap = (state: StoredContextView, blocks: readonly ContextBlock[]) => {
  const index = checkedIndex(state)
  const byId = new Map(mergeStoredInvestigations([index.receipts]).map(r => [r.questionId, r]))
  const selected = new Map<string, InvestigationReceipt[]>()
  for (const block of blocks) {
    const ids = Object.hasOwn(index.blocks, block.id) ? index.blocks[block.id] : []
    if (!Array.isArray(ids)) throw new InvestigationReplayError()
    selected.set(block.id, ids.map(id => {
      const receipt = byId.get(id)
      if (!receipt) throw new InvestigationReplayError()
      return receipt
    }))
  }
  return selected
}

export const investigationsForBlocks = (state: StoredContextView, blocks: readonly ContextBlock[]) =>
  mergeStoredInvestigations([...blockInvestigationMap(state, blocks).values()])

/** Retained groups keep their original dependency set. An edit or a newly derived group inherits the live input. */
export const indexContextInvestigations = (prior: StoredContextView | null, next: StoredContextView,
  context: RunContext, inherited?: ReadonlyMap<string, InvestigationReceipt[]>) => {
  const current = investigationReceipts(context.investigationCitations)
  const previous = new Map(prior?.manifest.blocks.map(b => [b.id, b]))
  const priorReceipts = prior && blockInvestigationMap(prior, prior.manifest.blocks)
  const blocks: Record<string, string[]> = Object.create(null) as Record<string, string[]>
  const sets: InvestigationReceipt[][] = [current, ...(prior ? [investigationsForRun(prior)] : [])]
  for (const block of next.manifest.blocks) {
    const carried = prior ? priorReceipts?.get(block.id) : inherited?.get(block.id)
    const dependencies = carried && (!prior || previous.get(block.id)?.hash === block.hash) ? carried : current
    if (dependencies.length) {
      blocks[block.id] = dependencies.map(r => r.questionId)
      sets.push(dependencies)
    }
  }
  const imported = mergeStoredInvestigations([context.inheritedInvestigationReceipts ?? [],
    prior ? inheritedInvestigationsForRun(prior) : []])
  return { revision: next.manifest.revision, receipts: mergeStoredInvestigations([...sets, imported]),
    inherited: imported.map(r => r.questionId), blocks }
}

/** Rechecking the same physical run's bytes must not turn its local steers into inherited claims. */
export const recheckContextInvestigations = async (deps: ExecutionDependencies, payload: RunExecuteJobPayload,
  context: RunContext, receipts: readonly InvestigationReceipt[]) => {
  if (!receipts.length) return
  const current = await resolveInvestigationCitations(deps, payload, context, receipts)
  context.investigationCitations = mergeInvestigationCitations(context, current)
}

export const admitContextInvestigations = (deps: ExecutionDependencies, payload: RunExecuteJobPayload,
  context: RunContext, state: StoredContextView, blocks: readonly ContextBlock[]) =>
  admitNarrativeInvestigations(deps, payload, context, investigationsForBlocks(state, blocks))
