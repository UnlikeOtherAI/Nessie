import type { AgentStoreItemKind, AgentStoreRemoved } from '@nessie/schemas'
import { z } from 'zod'

import { parseChecklistItemText, parseScheduleItemText } from './item-text.js'
import {
  AGENT_STORE_MODEL_CONCURRENCY,
  answerEntriesById,
  callWithOneRetry,
  isStorableText,
  packIntoBatches,
  runBounded,
  type AgentStoreModelOptions,
} from './model-calls.js'
import { AGENT_STORE_REWRITE_PROMPT } from './prompts.js'
import { fencedCodeBlocks } from './structural-markup.js'

/**
 * Step 3 of preparing a version, the rewrite
 * (docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "3 — The
 * rewrite"): each item rewritten by the model to name nobody and link
 * nowhere, keeping its method, voice, structure and language.
 *
 * The rewrite is a convenience, not a control. Its answer is text like any
 * other, scanned by every structural detector and the judge after it; nothing
 * here trusts it to have done its job, and `removed` is shown as counts, never
 * as proof.
 *
 * Calls: an instruction document or document per call, and short items —
 * memories, checklists, schedules — in batches of up to twenty, matched back
 * by id. A document longer than one answer can safely hold is rewritten a
 * section at a time, cut at blank lines outside code fences, and joined
 * again around exactly the whitespace it was cut at. One retry per call, then
 * the item is not prepared. A checklist or schedule must come back in its
 * shape (`item-text.ts`) or it was not rewritten.
 */

export type RewriteItemInput = { id: string; kind: AgentStoreItemKind; text: string }

export type RewriteOutcome =
  | { id: string; status: 'rewritten'; text: string; removed: AgentStoreRemoved }
  | { id: string; status: 'failed' }

export type RewriteOptions = AgentStoreModelOptions & {
  /** Each item's outcome as soon as it is known, so the job writes progress as it goes. */
  onSettled?: (outcomes: RewriteOutcome[]) => Promise<void>
}

const DOCUMENT_KINDS: ReadonlySet<AgentStoreItemKind> = new Set<AgentStoreItemKind>([
  'identity', 'working_rules', 'document',
])
/** About two thousand tokens of answer: inside every provider's default output allowance. */
export const REWRITE_CHUNK_CHARACTERS = 6_000
const SHORT_ITEM_BATCH = { maxCharacters: 6_000, maxItems: 20 }

const NO_REMOVALS: AgentStoreRemoved = { links: 0, numbers: 0, organisations: 0, other: 0, people: 0 }

const Count = z.number().int().nonnegative().default(0)
const RewriteAnswerEntrySchema = z.object({
  removed: z.object({ links: Count, numbers: Count, organisations: Count, other: Count, people: Count }),
  text: z.string(),
})

/**
 * A document cut into sections of at most `budget` characters that join back
 * into exactly the text: at a blank line outside a code fence where one is in
 * reach, else at a line break, else — one line longer than the budget — at
 * the budget itself.
 */
export const documentChunks = (text: string, budget: number = REWRITE_CHUNK_CHARACTERS): string[] => {
  if (text.length <= budget) return [text]
  const fences = fencedCodeBlocks(text)
  const lineStarts: number[] = []
  const blockStarts: number[] = []
  let previousBlank = false
  let offset = 0
  for (const line of text.split('\n')) {
    if (offset > 0) {
      lineStarts.push(offset)
      const inFence = fences.some((fence) => offset > fence.start && offset < fence.end)
      if (previousBlank && !inFence) blockStarts.push(offset)
    }
    previousBlank = line.trim() === ''
    offset += line.length + 1
  }
  const furthest = (cuts: readonly number[], from: number, limit: number): number => {
    let best = -1
    for (const cut of cuts) {
      if (cut > limit) break
      if (cut > from) best = cut
    }
    return best
  }
  const chunks: string[] = []
  let start = 0
  while (text.length - start > budget) {
    const limit = start + budget
    let cut = furthest(blockStarts, start, limit)
    if (cut === -1) cut = furthest(lineStarts, start, limit)
    if (cut === -1) {
      const unit = text.charCodeAt(limit)
      cut = unit >= 0xdc00 && unit <= 0xdfff ? limit - 1 : limit
    }
    chunks.push(text.slice(start, cut))
    start = cut
  }
  chunks.push(text.slice(start))
  return chunks
}

type Piece = {
  /** The id this piece goes to the model under; unique within the run. */
  key: string
  item: RewriteItemInput
  lead: string
  body: string
  trail: string
  /** The item's whole text: its shape is checked on the answer itself. */
  only: boolean
}

type AcceptedPiece = { body: string; removed: AgentStoreRemoved }
type PieceResult = AcceptedPiece | null

/** The text between its leading and trailing whitespace, which travel apart from it and come back unchanged. */
const framed = (text: string): Pick<Piece, 'lead' | 'body' | 'trail'> => {
  const withoutLead = text.trimStart()
  const body = withoutLead.trimEnd()
  return { body, lead: text.slice(0, text.length - withoutLead.length), trail: withoutLead.slice(body.length) }
}

const fitsShape = (kind: AgentStoreItemKind, text: string): boolean => {
  if (kind === 'checklist') return parseChecklistItemText(text) !== null
  if (kind === 'schedule') return parseScheduleItemText(text) !== null
  return true
}

const rewriteRequest = (pieces: readonly Piece[]) => ({
  purpose: 'rewrite' as const,
  system: AGENT_STORE_REWRITE_PROMPT,
  user: JSON.stringify({ items: pieces.map((piece) => ({ id: piece.key, kind: piece.item.kind, text: piece.body })) }),
})

const readRewrite = (answer: unknown, pieces: readonly Piece[]): Map<string, AcceptedPiece> => {
  const byId = answerEntriesById(answer, 'items')
  const accepted = new Map<string, AcceptedPiece>()
  for (const piece of pieces) {
    const parsed = RewriteAnswerEntrySchema.safeParse(byId.get(piece.key))
    if (!parsed.success || !isStorableText(parsed.data.text)) continue
    const body = parsed.data.text.trim()
    if (body === '') continue
    if (piece.only && !fitsShape(piece.item.kind, `${piece.lead}${body}${piece.trail}`)) continue
    accepted.set(piece.key, { body, removed: parsed.data.removed })
  }
  return accepted
}

const sumRemoved = (all: readonly AgentStoreRemoved[]): AgentStoreRemoved => all.reduce((sum, removed) => ({
  links: sum.links + removed.links,
  numbers: sum.numbers + removed.numbers,
  organisations: sum.organisations + removed.organisations,
  other: sum.other + removed.other,
  people: sum.people + removed.people,
}), NO_REMOVALS)

export const rewriteItems = async (
  items: readonly RewriteItemInput[],
  options: RewriteOptions,
): Promise<RewriteOutcome[]> => {
  const counter = { next: 0 }
  const piecesByItem = new Map<string, Piece[]>()
  for (const item of items) {
    const chunks = DOCUMENT_KINDS.has(item.kind) ? documentChunks(item.text) : [item.text]
    piecesByItem.set(item.id, chunks.map((chunk) => {
      counter.next += 1
      return { ...framed(chunk), item, key: String(counter.next), only: chunks.length === 1 }
    }))
  }
  const results = new Map<string, PieceResult>()
  const outcomes: RewriteOutcome[] = []
  const settled = new Set<string>()

  /** The items every piece of which is now answered, each once. */
  const settle = async (touched: Iterable<string>): Promise<void> => {
    const ready: RewriteOutcome[] = []
    for (const id of new Set(touched)) {
      const pieces = piecesByItem.get(id) ?? []
      if (settled.has(id) || !pieces.every((piece) => results.has(piece.key))) continue
      settled.add(id)
      const answered = pieces.map((piece) => results.get(piece.key) ?? null)
      ready.push(answered.every((result) => result !== null)
        ? {
          id,
          removed: sumRemoved(answered.map((result) => result?.removed ?? NO_REMOVALS)),
          status: 'rewritten',
          text: pieces.map((piece, index) => `${piece.lead}${answered[index]?.body ?? ''}${piece.trail}`).join(''),
        }
        : { id, status: 'failed' })
    }
    outcomes.push(...ready)
    if (ready.length > 0) await options.onSettled?.(ready)
  }

  const asked: Piece[] = []
  for (const piece of [...piecesByItem.values()].flat()) {
    if (piece.body !== '') {
      asked.push(piece)
      continue
    }
    // Nothing to rewrite: whitespace stays whitespace, and a shape that needs content fails.
    const fits = !piece.only || fitsShape(piece.item.kind, `${piece.lead}${piece.trail}`)
    results.set(piece.key, fits ? { body: '', removed: NO_REMOVALS } : null)
  }
  await settle(items.map((item) => item.id))

  const documents = asked.filter((piece) => DOCUMENT_KINDS.has(piece.item.kind)).map((piece) => [piece])
  const shortItems = packIntoBatches(
    asked.filter((piece) => !DOCUMENT_KINDS.has(piece.item.kind)),
    (piece) => piece.body.length,
    SHORT_ITEM_BATCH,
  )
  await runBounded([...documents, ...shortItems].map((batch) => async () => {
    const answers = await callWithOneRetry(batch, rewriteRequest, readRewrite, options)
    for (const piece of batch) results.set(piece.key, answers.get(piece.key) ?? null)
    await settle(batch.map((piece) => piece.item.id))
  }), options.concurrency ?? AGENT_STORE_MODEL_CONCURRENCY)
  return outcomes
}
