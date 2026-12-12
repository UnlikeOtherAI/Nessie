import type { ContextBlock, ContextSource } from '@deep/agent'
import { ContextDurabilityError, type StoredContextView } from './context-state-store.js'

const identity = (source: ContextSource) => JSON.stringify([source.id, source.version, source.hash])

/** Exact immutable dependencies, including spans of previously admitted blocks. */
export const receiptsForContextBlocks = (state: StoredContextView, blocks: readonly ContextBlock[]) => {
  const wanted = new Set<string>()
  const visiting = new Set<string>()
  const leaves = new Set(state.sourceReceipts.map(receipt => identity(receipt.source)))
  const visit = (source: ContextSource): void => {
    const key = identity(source)
    if (visiting.has(key)) throw new ContextDurabilityError('Context source dependencies contain a cycle')
    if (wanted.has(key)) return
    if (leaves.has(key)) { wanted.add(key); return }
    const spans = (state.spanSources ?? []).filter(span => identity(span.source) === key)
    if (!spans.length) throw new ContextDurabilityError('A referenced context source has no admitted receipt')
    visiting.add(key)
    for (const span of spans) for (const dependency of span.dependencies) visit(dependency)
    visiting.delete(key)
    wanted.add(key)
  }
  for (const block of blocks) for (const source of block.sources) visit(source)
  return state.sourceReceipts.filter(receipt => wanted.has(identity(receipt.source)))
}
