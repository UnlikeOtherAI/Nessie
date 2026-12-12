import { admitContextBlock, createContextManifest, hashJsonValue, type ContextBlock, type ContextManifest,
  type ManagedContextEdit } from '@deep/agent'
import type { ProviderMessage } from '@nessie/runtime'
import { estimateMessagesTokens, groupMessages, trimConversationToFit } from '../context-management.js'
import { runContextCompaction } from '../context-compaction.js'

type WorkingSpan = { blocks: ContextBlock[]; anchor?: ContextBlock; allowance: number }

/** Retention protects bytes; it must not move a request ahead of the history it follows. */
const workingSpans = (blocks: ContextBlock[], allowance: number): WorkingSpan[] => {
  const spans: WorkingSpan[] = [{ blocks: [], allowance: 0 }]
  for (const block of blocks) {
    if (block.retention === 'archived') continue
    if (block.retention === 'protected') {
      spans.at(-1)!.anchor = block
      spans.push({ blocks: [], allowance: 0 })
    } else spans.at(-1)!.blocks.push(block)
  }
  const weights = spans.map(span => estimateMessagesTokens(span.blocks.flatMap(block => block.messages)))
  let remainingAllowance = Math.max(0, Math.floor(allowance))
  const pending = new Set(weights.flatMap((weight, index) => weight ? [index] : []))
  // Preserve short complete spans first rather than giving a small tool batch
  // a fractional allowance too small to retain any of its indivisible group.
  for (;;) {
    const short = [...pending].filter(index => weights[index]! <= remainingAllowance / pending.size)
    if (!short.length) break
    for (const index of short) {
      spans[index]!.allowance = weights[index]!
      remainingAllowance -= weights[index]!
      pending.delete(index)
    }
  }
  const remaining = [...pending]
  if (remaining.length) {
    // Reserve each oversized span's indivisible trailing group when all tails
    // fit together so a recent atomic tool result is never needlessly dropped,
    // then distribute remaining budget fairly so one bloated span cannot starve
    // an already-compacted historical span.
    const tails = remaining.map(index => {
      const lastGroup = groupMessages(spans[index]!.blocks.flatMap(block => block.messages)).at(-1)
      return lastGroup ? Math.min(weights[index]!, estimateMessagesTokens(lastGroup)) : 0
    })
    const totalTails = tails.reduce((sum, tail) => sum + tail, 0)
    if (totalTails > 0 && totalTails <= remainingAllowance) {
      for (let i = 0; i < remaining.length; i++) {
        spans[remaining[i]!]!.allowance = tails[i]!
        remainingAllowance -= tails[i]!
      }
    }
    const caps = new Map(remaining.map(index => [index, weights[index]! - spans[index]!.allowance]))
    const active = new Set(remaining.filter(index => (caps.get(index) ?? 0) > 0))
    for (;;) {
      if (!active.size || remainingAllowance <= 0) break
      const short = [...active].filter(index => (caps.get(index) ?? 0) <= remainingAllowance / active.size)
      if (!short.length) break
      for (const index of short) {
        const add = caps.get(index)!
        spans[index]!.allowance += add
        remainingAllowance -= add
        active.delete(index)
      }
    }
    const rest = [...active]
    for (let i = 0; i < rest.length; i++) {
      const share = Math.floor(remainingAllowance / (rest.length - i))
      spans[rest[i]!]!.allowance += share
      remainingAllowance -= share
    }
  }
  return spans
}

/** Insert predecessor/assignment context without partitioning the incoming transcript by retention. */
export const initialContextBlocks = (incoming: ContextBlock[], inherited: ContextBlock[]): ContextBlock[] => {
  if (!inherited.length) return incoming
  const firstData = incoming.findIndex(block => block.messages.some(message => message.role !== 'system'))
  const cut = firstData < 0 ? incoming.length : firstData
  return [...incoming.slice(0, cut), ...inherited, ...incoming.slice(cut)]
}

/** A maintenance proposal sees the same request/amendment boundaries as ordinary inference. */
export const trimWorkingContext = (manifest: ContextManifest, allowance: number): ProviderMessage[] =>
  workingSpans(manifest.blocks, allowance).flatMap(span => [
    ...trimConversationToFit(span.blocks.flatMap(block => block.messages), span.allowance),
    ...(span.anchor?.messages ?? []),
  ])

/** Summaries replace only the editable span they describe, never crossing an immutable request. */
export const compactWorkingContext = async (manifest: ContextManifest, allowance: number,
  generateNote: (prompt: string) => Promise<string | null>, noteInputTokens?: number): Promise<ContextBlock[]> => {
  const blocks: ContextBlock[] = []
  // Utility inference receives the admitted protected context too. Its derived
  // notes keep that invocation lineage even when replacing just one editable span.
  const sources = [...new Map(manifest.blocks.filter(block => block.retention !== 'archived')
    .flatMap(block => block.sources).map(source => [hashJsonValue(source), source])).values()]
  let unusedAllowance = 0
  for (const [spanIndex, span] of workingSpans(manifest.blocks, allowance).entries()) {
    const messages = span.blocks.flatMap(block => block.messages)
    const spanTokens = estimateMessagesTokens(messages)
    const effectiveAllowance = span.allowance + unusedAllowance
    if (spanTokens <= effectiveAllowance) {
      blocks.push(...span.blocks)
      unusedAllowance = Math.max(0, effectiveAllowance - spanTokens)
    } else {
      const compacted = effectiveAllowance > 0 ? await runContextCompaction({ messages,
        targetTokens: effectiveAllowance, generateNote, ...(noteInputTokens ? { noteInputTokens } : {}) }) : null
      const next = trimConversationToFit(compacted ?? messages, effectiveAllowance)
      unusedAllowance = Math.max(0, effectiveAllowance - estimateMessagesTokens(next))
      const byFirstMessage = new Map(span.blocks.map(block => [block.messages[0], block]))
      for (const [index, group] of groupMessages(next).entries()) {
        // Groups kept verbatim retain their source receipts and original purpose.
        const original = byFirstMessage.get(group[0])
        if (original && group.length === original.messages.length
          && group.every((message, offset) => message.role !== 'system' && message === original.messages[offset])) {
          blocks.push(original)
          continue
        }
        blocks.push(admitContextBlock({ id: `compact:${manifest.revision + 1}:${spanIndex}:${index}`,
          scope: manifest.scope, kind: 'working', retention: 'editable', trust: 'derived', sources,
          messages: group.map(message => message.role === 'system' ? { role: 'user',
            content: message.content } : message) }))
      }
    }
    if (span.anchor) blocks.push(span.anchor)
  }
  return blocks
}

/** The shared edit validator owns bytes/lineage; the product retains their causal placement. */
export const orderManagedContextEdit = (previous: ContextManifest, edit: ManagedContextEdit,
  candidate: ContextManifest): ContextManifest => {
  const spans = workingSpans(previous.blocks, 0)
  const positions = new Map(spans.flatMap((span, index) => span.blocks.map(block => [block.id, index] as const)))
  const working = candidate.blocks.filter(block => block.retention !== 'protected')
  const replacements: ContextBlock[][] = spans.map(() => [])
  for (const [index, selection] of edit.blocks.entries()) {
    const sourceId = selection.type === 'retain' ? selection.id
      : selection.type === 'span' && selection.sourceId.startsWith('block:') ? selection.sourceId.slice(6) : null
    // A new derived note/evidence span describes the current invocation, while
    // a retained historical group stays before the request it originally preceded.
    const position = sourceId ? positions.get(sourceId) ?? spans.length - 1 : spans.length - 1
    replacements[position]!.push(working[index]!)
  }
  return createContextManifest({ ...candidate, blocks: spans.flatMap((span, index) => [
    ...replacements[index]!, ...(span.anchor ? [span.anchor] : []),
  ]) })
}
