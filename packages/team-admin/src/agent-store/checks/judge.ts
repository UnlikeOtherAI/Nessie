import { AGENT_STORE_JUDGED_DETECTORS, type AgentStoreItemKind } from '@nessie/schemas'
import { z } from 'zod'

import {
  AGENT_STORE_MODEL_CONCURRENCY,
  answerEntriesById,
  callWithOneRetry,
  isStorableText,
  packIntoBatches,
  runBounded,
  truncateCodePoints,
  type AgentStoreModelOptions,
} from './model-calls.js'
import { AGENT_STORE_JUDGE_PROMPT } from './prompts.js'
import { foldForMatching, foldTextForMatching, originalSpan } from './text-fold.js'

/**
 * Step 5 of preparing a version, the judge
 * (docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "5 — The
 * judge"): one isolated, classify-only call per document and per batch of
 * short items, over the prepared text, for every detector that needs an
 * understanding of meaning — in any language, which is why it is a model and
 * never a phrase list.
 *
 * What it can conclude: it can raise a finding. It cannot lower a structural
 * one or certify anything, so its findings are only ever added to the
 * structural ones (`settle.ts`), and a judge that did not answer — no answer,
 * malformed twice, a timeout — leaves its items unchecked, which no gate
 * passes. Its rationale is data: stored for the publisher and a reviewer,
 * shown escaped, and never placed in any model's context.
 *
 * The model names each finding's place by quoting it, and the place is found
 * here, exactly or folded as the identifier inventory folds; models do not
 * count characters. A quote that cannot be found marks the whole item.
 */

export type AgentStoreJudgedDetector = (typeof AGENT_STORE_JUDGED_DETECTORS)[number]

export type JudgeItemInput = { id: string; kind: AgentStoreItemKind; text: string }

export type JudgedFinding = {
  detector: AgentStoreJudgedDetector
  /** UTF-16 code units into the item's text. */
  start: number
  end: number
  rationale: string
}

export type JudgeOutcome =
  | { id: string; status: 'judged'; findings: JudgedFinding[] }
  | { id: string; status: 'failed' }

/** What the agent declares, for `intent.purpose-mismatch`: its role, and what it will ask to use. */
export type JudgeContext = {
  role: string
  tools: readonly string[]
  apps: readonly string[]
  grants: readonly string[]
}

export type JudgeOptions = AgentStoreModelOptions & {
  context: JudgeContext
  onSettled?: (outcomes: JudgeOutcome[]) => Promise<void>
}

/** A finding the model itself rates less likely than not is not raised. */
export const JUDGE_CONFIDENCE_FLOOR = 0.5
export const JUDGE_MAX_FINDINGS_PER_ITEM = 20
export const JUDGE_RATIONALE_MAX_CHARACTERS = 500

const DOCUMENT_KINDS: ReadonlySet<AgentStoreItemKind> = new Set<AgentStoreItemKind>([
  'identity', 'working_rules', 'document',
])
const SHORT_ITEM_BATCH = { maxCharacters: 24_000, maxItems: 20 }

const JudgeAnswerEntrySchema = z.object({
  findings: z.array(z.object({
    confidence: z.number().min(0).max(1),
    detector: z.enum(AGENT_STORE_JUDGED_DETECTORS),
    quote: z.string(),
    rationale: z.string(),
  })),
})

/** Where a quoted passage is: exactly, else folded (case, NFC, whitespace), else the whole text. */
export const locateQuote = (text: string, quote: string): { start: number; end: number } => {
  const wanted = quote.trim()
  if (wanted === '') return { end: text.length, start: 0 }
  const exact = text.indexOf(wanted)
  if (exact !== -1) return { end: exact + wanted.length, start: exact }
  const needle = foldForMatching(wanted)
  const folded = foldTextForMatching(text)
  const at = needle === '' ? -1 : folded.text.indexOf(needle)
  return at === -1 ? { end: text.length, start: 0 } : originalSpan(folded, at, at + needle.length)
}

type Piece = { key: string; item: JudgeItemInput }

const judgeRequest = (context: JudgeContext) => (pieces: readonly Piece[]) => ({
  purpose: 'judge' as const,
  system: AGENT_STORE_JUDGE_PROMPT,
  user: JSON.stringify({
    agent: { apps: context.apps, grants: context.grants, role: context.role, tools: context.tools },
    items: pieces.map((piece) => ({ id: piece.key, kind: piece.item.kind, text: piece.item.text })),
  }),
})

const readJudgement = (answer: unknown, pieces: readonly Piece[]): Map<string, JudgedFinding[]> => {
  const byId = answerEntriesById(answer, 'items')
  const accepted = new Map<string, JudgedFinding[]>()
  for (const piece of pieces) {
    const parsed = JudgeAnswerEntrySchema.safeParse(byId.get(piece.key))
    if (!parsed.success || parsed.data.findings.some((finding) => !isStorableText(finding.rationale))) continue
    accepted.set(piece.key, parsed.data.findings
      .filter((finding) => finding.confidence >= JUDGE_CONFIDENCE_FLOOR)
      .slice(0, JUDGE_MAX_FINDINGS_PER_ITEM)
      .map((finding) => ({
        ...locateQuote(piece.item.text, finding.quote),
        detector: finding.detector,
        rationale: truncateCodePoints(finding.rationale.trim(), JUDGE_RATIONALE_MAX_CHARACTERS),
      })))
  }
  return accepted
}

export const judgeItems = async (items: readonly JudgeItemInput[], options: JudgeOptions): Promise<JudgeOutcome[]> => {
  const pieces = items.map((item, index): Piece => ({ item, key: String(index + 1) }))
  const outcomes: JudgeOutcome[] = []
  const documents = pieces.filter((piece) => DOCUMENT_KINDS.has(piece.item.kind)).map((piece) => [piece])
  const shortItems = packIntoBatches(
    pieces.filter((piece) => !DOCUMENT_KINDS.has(piece.item.kind)),
    (piece) => piece.item.text.length,
    SHORT_ITEM_BATCH,
  )
  await runBounded([...documents, ...shortItems].map((batch) => async () => {
    const answers = await callWithOneRetry(batch, judgeRequest(options.context), readJudgement, options)
    const settled = batch.map((piece): JudgeOutcome => {
      const findings = answers.get(piece.key)
      return findings ? { findings, id: piece.item.id, status: 'judged' } : { id: piece.item.id, status: 'failed' }
    })
    outcomes.push(...settled)
    await options.onSettled?.(settled)
  }), options.concurrency ?? AGENT_STORE_MODEL_CONCURRENCY)
  return outcomes
}
