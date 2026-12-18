import { selectWithinBudget, type BudgetOmissionReason } from '@deep/agent'

import { DEFAULT_CONTEXT_WINDOW_TOKENS } from '../context-window.js'
import { estimateTokens } from '../context-management.js'
import { MAX_STANDING_FACTS } from './standing-facts.js'

/**
 * The memory section of a run's prompt is one bounded block: sized by the
 * model's window, filled whole entry by whole entry in rank order, allowed to
 * be empty, and measured per call
 * (docs/plans/2026-11-03-agent-learning/context-budget.md). The budget caps
 * injection only, never storage, recall depth or what the agent may read on
 * request.
 */

/** One card slot, recalled thought or learned entry, its `[memory <id>]` reference included. */
export const MEMORY_ENTRY_CHARS = 220
/** At most this many procedure index lines are offered. */
export const MAX_PROCEDURE_INDEX_LINES = 3
/** A procedure line below this similarity is never offered. */
export const PROCEDURE_INDEX_FLOOR = 0.45
/**
 * A recalled thought whose cosine to the question is below its embedding
 * model's floor is dropped. Cosine scales differ by model, so a floor exists
 * only for a model the recall benchmark measured
 * (docs/testing/memory-recall-benchmark.md); any other model keeps every
 * thought. jina-embeddings-v3 at 0.60, on 10 November 2026 with 10,000
 * memories: the right memory stays among those kept for 82% of questions
 * against 85% with no floor, and a prompt nothing answers keeps 0.3 memories
 * instead of 5.
 */
export const THOUGHT_FLOORS: Readonly<Record<string, number>> = { 'jina-embeddings-v3': 0.6 }

export const thoughtFloorFor = (embeddingModel: string | null | undefined): number | null =>
  (embeddingModel ? THOUGHT_FLOORS[embeddingModel] : undefined) ?? null

/** The memory block's sections, one telemetry label each, in the order they are filled and shown. */
export const MEMORY_SECTION_LABELS = ['memory_cards', 'memory_procedures', 'memory_thoughts', 'memory_learned'] as const
export type MemorySectionLabel = typeof MEMORY_SECTION_LABELS[number]

/**
 * Every prompt section the budget touches, measured per main call: the four
 * memory sections and the two bounded elsewhere whose size should be visible.
 */
export const PROMPT_SECTION_LABELS = [...MEMORY_SECTION_LABELS, 'todo_facts', 'admitted_checkpoint'] as const
export type PromptSectionLabel = typeof PROMPT_SECTION_LABELS[number]

/**
 * The memory block's budget for a model window. Tiers rather than a ratio, so
 * the number an operator reads in Timing is one of three.
 */
export const memorySectionBudgetTokens = (modelContextWindowTokens: number | null | undefined): number => {
  const window = modelContextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS
  if (window <= 32_768) return 240
  if (window <= 98_304) return 480
  return 900
}

/** Keep UTF-16 offsets and caps without splitting a supplementary character. */
export const memoryTextBoundary = (value: string, offset: number): number => {
  const before = value.charCodeAt(offset - 1)
  const after = value.charCodeAt(offset)
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff ? offset - 1 : offset
}

export const truncateForContext = (value: string, maxLength: number): string =>
  value.length <= maxLength ? value : `${value.slice(0, memoryTextBoundary(value, maxLength - 3))}...`


/**
 * One candidate line. `reference` (`[memory <id>]`) is kept whole and counts
 * against the entry's length; only `text` is ever shortened.
 */
export type MemoryEntry = { id: string; text: string; reference?: string; score?: number
  /** The line is a pointer to a body read with `memory_read`, not the memory itself. */
  index?: boolean }

type MemorySections = {
  /** How the person asking has told this agent to answer them, newest first (`recallStatedPreferences`). */
  preferences?: readonly MemoryEntry[]
  cards: readonly MemoryEntry[]
  procedures: readonly MemoryEntry[]
  thoughts: readonly MemoryEntry[]
  learned: readonly MemoryEntry[]
}

export type MemorySectionInput = MemorySections & {
  /** Selected short facts whose complete text and citation fit both prompt formats. */
  completeThoughtIds?: readonly string[]
}

type Section = { label: MemorySectionLabel; key: keyof MemorySections; heading: string; cap?: number
  /** The cap covers the text alone, and the reference follows it. */
  wholeText?: boolean
  line: (body: string, index: number) => string
  /** What one entry is called when it stands in a block of its own (`renderMemoryBlocks`). */
  single?: string }

const SECTIONS: readonly Section[] = [
  // What they said themselves, so it is followed, not weighed as dated evidence.
  { label: 'memory_cards', key: 'preferences', cap: MEMORY_ENTRY_CHARS, wholeText: true,
    heading: 'The person asking told you how they want to be answered. Follow it in this reply, unless this message '
      + 'asks for something else. Newest first; where two disagree, the newer one counts:',
    line: (body) => `- ${body}`, single: 'How they want to be answered, so follow it:' },
  { label: 'memory_cards', key: 'cards', heading: 'How the person asking wants to be treated:',
    cap: MEMORY_ENTRY_CHARS, line: (body) => `- ${body}` },
  { label: 'memory_procedures', key: 'procedures', heading: 'Procedures that may apply:',
    line: (body) => `- ${body}`, single: 'Procedure that may apply:' },
  { label: 'memory_thoughts', key: 'thoughts', heading: 'Relevant long-term memories:',
    cap: MEMORY_ENTRY_CHARS, line: (body, index) => `${index + 1}. ${body}`, single: 'Memory:' },
  { label: 'memory_learned', key: 'learned', heading: 'Learned memories:',
    cap: MEMORY_ENTRY_CHARS, line: (body) => `- ${body}`, single: 'Learned memory:' },
]

const entryBody = (entry: MemoryEntry, section: Section, input: MemorySectionInput): string => {
  const reference = entry.reference ? ` ${entry.reference}` : ''
  const text = entry.text.trim()
  // Procedure conditions can end in an exception. The packer prices the whole index line.
  if (section.cap === undefined || (section.key === 'thoughts' && input.completeThoughtIds?.includes(entry.id))) {
    return text + reference
  }
  return truncateForContext(text, section.wholeText ? section.cap : Math.max(4, section.cap - reference.length))
    + reference
}

export type RenderedMemorySection = {
  text: string | null
  /** Estimated tokens per section that rendered; absent sections are absent. */
  sections: Partial<Record<MemorySectionLabel, number>>
}

/** The block exactly as the prompt carries it, and what each section of it costs. */
export const renderMemorySection = (input: MemorySectionInput): RenderedMemorySection => {
  const parts: string[] = []
  const sections: RenderedMemorySection['sections'] = {}
  for (const section of SECTIONS) {
    const entries = input[section.key] ?? []
    if (entries.length === 0) continue
    const part = [
      section.heading,
      ...entries.map((entry, index) => section.line(entryBody(entry, section, input), index)),
    ].join('\n')
    parts.push(part)
    sections[section.label] = (sections[section.label] ?? 0) + estimateTokens(part)
  }
  return { text: parts.length > 0 ? parts.join('\n\n') : null, sections }
}

/**
 * One block of an Agent-managed run's memory: its text, the section it is
 * measured under, and the memory it holds. `applies` is true when the text is
 * the memory itself, so keeping it is using it; an index line is only a
 * pointer.
 */
export type MemoryBlock = { text: string; section: MemorySectionLabel; memoryId?: string; applies?: boolean }

/**
 * The same entries as `renderMemorySection`, one block per memory, for a run
 * whose agent edits its own working view
 * (docs/standards/working-context.md → "Recalled memories"): the agent keeps
 * or drops each memory by its block. The card slots stay one block: together
 * they describe one person, and none carries a reference.
 */
export const renderMemoryBlocks = (input: MemorySectionInput): MemoryBlock[] => SECTIONS.flatMap((section) => {
  const entries = input[section.key] ?? []
  if (entries.length === 0) return []
  const single = section.single
  if (!single) {
    return [{ section: section.label, text: [section.heading,
      ...entries.map((entry, index) => section.line(entryBody(entry, section, input), index))].join('\n') }]
  }
  return entries.map((entry) => ({
    applies: (section.key === 'thoughts' || section.key === 'preferences') && !entry.index,
    memoryId: entry.id,
    section: section.label,
    text: `${single} ${entryBody(entry, section, input)}`,
  }))
})

type Candidate = { key: keyof MemorySections; entry: MemoryEntry }

export type PackedMemorySection = RenderedMemorySection & {
  budgetTokens: number
  /** What was kept, per section, in the order it renders. */
  selected: MemorySectionInput
  omitted: Array<{ id: string; section: MemorySectionLabel; reason: BudgetOmissionReason }>
  tokens: number
}

const belowFloor = (entry: MemoryEntry, floor: number | null): boolean =>
  floor !== null && entry.score !== undefined && entry.score < floor

/**
 * Thoughts and learned entries have no common score, so their fused rank is
 * reciprocal-rank fusion of two disjoint lists with equal weight: alternation.
 */
const interleave = <T>(left: readonly T[], right: readonly T[]): T[] =>
  Array.from({ length: Math.max(left.length, right.length) }, (_, index) => [left[index], right[index]])
    .flat().filter((item): item is T => item !== undefined)

/** This many of the newest stated preferences lead the block whatever they cost. */
export const LEADING_PREFERENCES = 5

/**
 * The stated preferences that come before everything else: the newest few, and
 * later ones only while they hold less than half the block. Each is about every
 * reply, but a procedure or a fact that never reaches the prompt is not
 * followed either. The rest take what the block has left at the end.
 */
const leadingPreferences = (preferences: readonly MemoryEntry[], budgetTokens: number): number => {
  const costs = (count: number): number => {
    const { text } = renderMemorySection({ cards: [], learned: [], preferences: preferences.slice(0, count),
      procedures: [], thoughts: [] })
    return text ? estimateTokens(text) : 0
  }
  let count = Math.min(LEADING_PREFERENCES, preferences.length)
  while (count < preferences.length && costs(count + 1) <= budgetTokens / 2) count += 1
  return count
}

/**
 * Fill the block in order — leading stated preferences, card slots, procedure index lines, then thoughts
 * and learned entries by fused rank, then the other preferences — whole entries only, until the budget is
 * spent. Below-floor procedures and thoughts cost nothing and are omitted; a
 * block with nothing kept renders nothing. `thoughtFloor` is the embedding
 * model's (`thoughtFloorFor`); without one no thought is floored.
 *
 * `standing` holds the asking person's standing facts
 * (`recallStandingFacts`). They are thoughts no question ranks, so they come
 * last and take only the budget the ranked entries left: they never displace
 * one, and a small window's block may hold none.
 */
export const packMemorySection = (
  input: MemorySectionInput & { budgetTokens: number; thoughtFloor?: number | null
    standing?: readonly MemoryEntry[] },
): PackedMemorySection => {
  const floored: PackedMemorySection['omitted'] = []
  const procedures: MemoryEntry[] = []
  for (const entry of input.procedures) {
    if (belowFloor(entry, PROCEDURE_INDEX_FLOOR) || procedures.length >= MAX_PROCEDURE_INDEX_LINES) {
      floored.push({ id: entry.id, reason: belowFloor(entry, PROCEDURE_INDEX_FLOOR) ? 'floor' : 'budget',
        section: 'memory_procedures' })
    } else procedures.push(entry)
  }
  const thoughts = input.thoughts.filter((entry) => {
    if (!belowFloor(entry, input.thoughtFloor ?? null)) return true
    floored.push({ id: entry.id, reason: 'floor', section: 'memory_thoughts' })
    return false
  })
  const preferences = (input.preferences ?? []).map((entry) => ({ entry, key: 'preferences' as const }))
  const leading = leadingPreferences(input.preferences ?? [], input.budgetTokens)
  const candidates: Candidate[] = [
    ...preferences.slice(0, leading),
    ...input.cards.map((entry) => ({ entry, key: 'cards' as const })),
    ...procedures.map((entry) => ({ entry, key: 'procedures' as const })),
    ...interleave<Candidate>(thoughts.map((entry) => ({ entry, key: 'thoughts' as const })),
      input.learned.map((entry) => ({ entry, key: 'learned' as const }))),
    ...preferences.slice(leading),
    ...(input.standing ?? []).slice(0, MAX_STANDING_FACTS).map((entry) => ({ entry, key: 'thoughts' as const })),
  ]
  const grouped = (chosen: readonly Candidate[]): MemorySectionInput => ({
    preferences: chosen.filter((item) => item.key === 'preferences').map((item) => item.entry),
    cards: chosen.filter((item) => item.key === 'cards').map((item) => item.entry),
    learned: chosen.filter((item) => item.key === 'learned').map((item) => item.entry),
    procedures: chosen.filter((item) => item.key === 'procedures').map((item) => item.entry),
    thoughts: chosen.filter((item) => item.key === 'thoughts').map((item) => item.entry),
  })
  const tokensOf = (chosen: readonly Candidate[]): number => {
    const text = renderMemorySection(grouped(chosen)).text
    return text ? estimateTokens(text) : 0
  }
  // What an entry adds is what the whole block grows by, heading and numbering
  // included, so the sum is the block's own estimate.
  const selection = selectWithinBudget(candidates, {
    budgetTokens: input.budgetTokens,
    estimate: (item, kept) => tokensOf([...kept, item]) - tokensOf(kept),
  })
  const completeThoughtIds: string[] = []
  const selected = { ...grouped(selection.kept), completeThoughtIds }
  // Give already-admitted short facts their ending when only the citation made
  // them overflow. Never displace another selected memory to extend a preview.
  for (const entry of selected.thoughts) {
    const length = entry.text.trim().length
    if (entry.index || !entry.reference || length > MEMORY_ENTRY_CHARS
      || length + 1 + entry.reference.length <= MEMORY_ENTRY_CHARS) continue
    completeThoughtIds.push(entry.id)
    const blockTokens = renderMemoryBlocks(selected).reduce((sum, block) => sum + estimateTokens(block.text), 0)
    if (estimateTokens(renderMemorySection(selected).text!) > input.budgetTokens || blockTokens > input.budgetTokens) {
      completeThoughtIds.pop()
    }
  }
  const rendered = renderMemorySection(selected)
  const labelOf = (key: keyof MemorySectionInput): MemorySectionLabel =>
    SECTIONS.find((section) => section.key === key)!.label
  return {
    ...rendered,
    budgetTokens: input.budgetTokens,
    omitted: [...floored, ...selection.omitted.map(({ item, reason }) =>
      ({ id: item.entry.id, reason, section: labelOf(item.key) }))],
    selected,
    tokens: rendered.text ? estimateTokens(rendered.text) : 0,
  }
}
