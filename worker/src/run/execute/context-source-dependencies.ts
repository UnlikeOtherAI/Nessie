import type { ContextBlock, ContextSource } from '@deep/agent'
import type { StoredContextView } from './context-state-store.js'

const identity = (source: ContextSource) => JSON.stringify([source.id, source.version, source.hash])

/** Exact immutable dependencies, including spans of previously admitted blocks. */
export const receiptsForContextBlocks = (state: StoredContextView, blocks: readonly ContextBlock[]) => {
  const wanted = new Set(blocks.flatMap(block => block.sources.map(identity)))
  let changed = true
  while (changed) {
    changed = false
    for (const span of state.spanSources ?? []) {
      if (!wanted.has(identity(span.source))) continue
      for (const dependency of span.dependencies) if (!wanted.has(identity(dependency))) {
        wanted.add(identity(dependency)); changed = true
      }
    }
  }
  return state.sourceReceipts.filter(receipt => wanted.has(identity(receipt.source)))
}
