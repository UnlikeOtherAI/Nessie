import { DEFAULT_CONTEXT_WINDOW_TOKENS } from '../context-window.js'
import { estimateTokens } from '../context-management.js'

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
/** One procedure index line (n4 fills the slot). */
export const PROCEDURE_INDEX_LINE_CHARS = 200
/** At most this many procedure index lines are offered. */
export const MAX_PROCEDURE_INDEX_LINES = 3
/** A procedure line below this similarity is never offered. */
export const PROCEDURE_INDEX_FLOOR = 0.45
/** A recalled thought below this similarity is dropped; null until the evaluation sets one. */
export const THOUGHT_FLOOR: number | null = null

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

export const truncateForContext = (value: string, maxLength: number): string =>
  value.length <= maxLength ? value : `${value.slice(0, maxLength - 3)}...`

/**
 * One candidate line. `reference` (`[memory <id>]`) is kept whole and counts
 * against the entry's length; only `text` is ever shortened.
 */
export type MemoryEntry = { id: string; text: string; reference?: string; score?: number }

export type MemorySectionInput = {
  cards: readonly MemoryEntry[]
  procedures: readonly MemoryEntry[]
  thoughts: readonly MemoryEntry[]
  learned: readonly MemoryEntry[]
}

type Section = { label: MemorySectionLabel; key: keyof MemorySectionInput; heading: string; cap: number
  line: (body: string, index: number) => string }

const SECTIONS: readonly Section[] = [
  { label: 'memory_cards', key: 'cards', heading: 'How the person asking wants to be treated:',
    cap: MEMORY_ENTRY_CHARS, line: (body) => `- ${body}` },
  { label: 'memory_procedures', key: 'procedures', heading: 'Procedures that may apply:',
    cap: PROCEDURE_INDEX_LINE_CHARS, line: (body) => `- ${body}` },
  { label: 'memory_thoughts', key: 'thoughts', heading: 'Relevant long-term memories:',
    cap: MEMORY_ENTRY_CHARS, line: (body, index) => `${index + 1}. ${body}` },
  { label: 'memory_learned', key: 'learned', heading: 'Learned memories:',
    cap: MEMORY_ENTRY_CHARS, line: (body) => `- ${body}` },
]

const entryBody = (entry: MemoryEntry, cap: number): string => {
  const reference = entry.reference ? ` ${entry.reference}` : ''
  return `${truncateForContext(entry.text.trim(), Math.max(4, cap - reference.length))}${reference}`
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
    const entries = input[section.key]
    if (entries.length === 0) continue
    const part = [section.heading, ...entries.map((entry, index) => section.line(entryBody(entry, section.cap), index))]
      .join('\n')
    parts.push(part)
    sections[section.label] = estimateTokens(part)
  }
  return { text: parts.length > 0 ? parts.join('\n\n') : null, sections }
}

export type BudgetOmissionReason = 'budget' | 'floor'

/**
 * Whole-record greedy selection inside a token budget, in caller order: an
 * item that does not fit is omitted with a reason and the scan continues.
 * Local equivalent of deep.agent's `selectWithinBudget`, same signature, so
 * the swap after the pin bump is mechanical.
 */
export const selectWithinBudget = <T>(items: readonly T[], options: {
  budgetTokens: number
  estimate: (item: T, kept: readonly T[]) => number
  baseTokens?: number
  minScore?: number
  score?: (item: T) => number
}): { kept: T[]; omitted: Array<{ item: T; reason: BudgetOmissionReason }>; tokens: number } => {
  const kept: T[] = []
  const omitted: Array<{ item: T; reason: BudgetOmissionReason }> = []
  let tokens = options.baseTokens ?? 0
  for (const item of items) {
    if (options.minScore !== undefined && options.score && options.score(item) < options.minScore) {
      omitted.push({ item, reason: 'floor' })
      continue
    }
    const cost = options.estimate(item, kept)
    if (tokens + cost <= options.budgetTokens) {
      kept.push(item)
      tokens += cost
    } else omitted.push({ item, reason: 'budget' })
  }
  return { kept, omitted, tokens }
}

type Candidate = { key: keyof MemorySectionInput; entry: MemoryEntry }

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

/**
 * Fill the block in order — card slots, procedure index lines, then thoughts
 * and learned entries by fused rank — whole entries only, until the budget is
 * spent. Below-floor procedures (and thoughts, once a floor is set) cost
 * nothing and are omitted; a block with nothing kept renders nothing.
 */
export const packMemorySection = (input: MemorySectionInput & { budgetTokens: number }): PackedMemorySection => {
  const floored: PackedMemorySection['omitted'] = []
  const procedures: MemoryEntry[] = []
  for (const entry of input.procedures) {
    if (belowFloor(entry, PROCEDURE_INDEX_FLOOR) || procedures.length >= MAX_PROCEDURE_INDEX_LINES) {
      floored.push({ id: entry.id, reason: belowFloor(entry, PROCEDURE_INDEX_FLOOR) ? 'floor' : 'budget',
        section: 'memory_procedures' })
    } else procedures.push(entry)
  }
  const thoughts = input.thoughts.filter((entry) => {
    if (!belowFloor(entry, THOUGHT_FLOOR)) return true
    floored.push({ id: entry.id, reason: 'floor', section: 'memory_thoughts' })
    return false
  })
  const candidates: Candidate[] = [
    ...input.cards.map((entry) => ({ entry, key: 'cards' as const })),
    ...procedures.map((entry) => ({ entry, key: 'procedures' as const })),
    ...interleave<Candidate>(thoughts.map((entry) => ({ entry, key: 'thoughts' as const })),
      input.learned.map((entry) => ({ entry, key: 'learned' as const }))),
  ]
  const grouped = (chosen: readonly Candidate[]): MemorySectionInput => ({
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
  const selected = grouped(selection.kept)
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
