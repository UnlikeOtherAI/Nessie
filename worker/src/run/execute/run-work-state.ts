// The run's work log and plan, kept on `runs.context_view` beside the manifest.
//
// The log is typed receipts that tools declare about the targets they touched
// (created, changed, read, not found), never text parsed from their output.
// The plan is the agent's own list of steps. Both are copied to a
// continuation, survive every condensation as one block rebuilt only then (so
// the cached prefix holds between condensations), and are bounded for a 128k
// model. See docs/standards/working-context.md#work-log-and-plan.

import { z } from 'zod'

export type WorkReceiptKind = 'created' | 'changed' | 'read' | 'not_found'
/** What a tool declares about one target it touched. */
export type WorkReceiptDraft = { kind: WorkReceiptKind; targetKey: string; label?: string }
export type WorkReceipt = WorkReceiptDraft & {
  tool: string; runId: string; evidenceId?: string; at: string
  /** The epoch it was last touched in, and the one its target was first reached in. */
  epoch: number; firstEpoch: number
}
export type PlanStatus = 'open' | 'done' | 'dropped'
export type PlanItem = { id: string; text: string; status: PlanStatus; evidenceIds?: string[] }
export type RunWorkState = {
  version: 1
  /** Condensations so far in this run and the continuation chain it carries on. */
  epoch: number
  receipts: WorkReceipt[]
  plan: { items: PlanItem[]; rules?: string; nextId: number; folded: number }
  /** Plan steps finished since the last condensation. */
  epochTicks: number
  /** Condensations in a row with no write, no finished step and no new target. */
  emptyEpochs: number
  /** The run paused itself for no progress; whoever continues it starts the count again. */
  stalled?: boolean
}

/** Stored bounds. Reads past them fold away oldest first; writes are never dropped. */
export const MAX_WORK_RECEIPTS = 2_000
export const MAX_PLAN_ITEMS = 100
export const PLAN_ITEM_CHARS = 200
export const PLAN_RULES_CHARS = 2_000
const LABEL_CHARS = 120
const TARGET_CHARS = 300

export const emptyWorkState = (): RunWorkState => ({ version: 1, epoch: 0, receipts: [],
  plan: { items: [], nextId: 1, folded: 0 }, epochTicks: 0, emptyEpochs: 0 })

const bounded = (text: string, chars: number): string =>
  text.length <= chars ? text : `${text.slice(0, chars - 1)}…`
const isWrite = (receipt: WorkReceipt): boolean => receipt.kind === 'created' || receipt.kind === 'changed'

const receiptKey = (receipt: WorkReceipt): string => `${receipt.kind} ${receipt.targetKey}`

/**
 * Each kind of touch is kept once per target, newest last, remembering the
 * epoch its target was first reached in, so appending the same receipt again
 * changes nothing and a repeat read never looks like a new target.
 */
export const appendReceipts = (state: RunWorkState, receipts: readonly WorkReceipt[]): RunWorkState => {
  if (!receipts.length) return state
  const first = new Map(state.receipts.map(receipt => [receiptKey(receipt), receipt.firstEpoch]))
  const incoming = new Map<string, WorkReceipt>()
  for (const receipt of receipts) {
    const next = { ...receipt, targetKey: bounded(receipt.targetKey, TARGET_CHARS),
      ...(receipt.label ? { label: bounded(receipt.label, LABEL_CHARS) } : {}) }
    const key = receiptKey(next)
    incoming.delete(key)
    incoming.set(key, { ...next, firstEpoch: Math.min(next.firstEpoch, first.get(key) ?? next.firstEpoch) })
  }
  let kept = [...state.receipts.filter(receipt => !incoming.has(receiptKey(receipt))), ...incoming.values()]
  while (kept.length > MAX_WORK_RECEIPTS) {
    const oldestRead = kept.findIndex(receipt => !isWrite(receipt))
    if (oldestRead < 0) break
    kept = [...kept.slice(0, oldestRead), ...kept.slice(oldestRead + 1)]
  }
  return { ...state, receipts: kept }
}

/** The newest read of a target that kept its result, for answering a repeat from the saved copy. */
export const savedRead = (state: RunWorkState | undefined, targetKey: string): WorkReceipt | null =>
  [...state?.receipts ?? []].reverse().find(receipt => receipt.kind === 'read' && receipt.targetKey === targetKey
    && receipt.evidenceId !== undefined) ?? null

/**
 * Originals the open plan or the current condensation epoch still relies on;
 * retirement keeps them. The epoch just closed counts as current: its save
 * turn's reads were shown only as a short preview, and the rebuilt context
 * points at them.
 */
export const workEvidenceInUse = (state: RunWorkState | undefined, runId: string): string[] => !state ? [] : [
  ...state.plan.items.filter(item => item.status === 'open').flatMap(item => item.evidenceIds ?? []),
  ...state.receipts.filter(receipt => receipt.epoch >= state.epoch - 1 && receipt.runId === runId
    && receipt.evidenceId).map(receipt => receipt.evidenceId!),
]

/**
 * Close the epoch at a condensation. It made progress when it wrote something,
 * finished a plan step, or reached a target no earlier epoch had. A miss is
 * not progress.
 */
export const closeWorkEpoch = (state: RunWorkState): RunWorkState => {
  const current = state.receipts.filter(receipt => receipt.epoch === state.epoch)
  const progress = state.epochTicks > 0 || current.some(isWrite)
    || current.some(receipt => receipt.kind === 'read' && receipt.firstEpoch === state.epoch)
  return { ...state, epoch: state.epoch + 1, epochTicks: 0, emptyEpochs: progress ? 0 : state.emptyEpochs + 1 }
}

/** A continuation carries the log and plan on; a person continuing a stalled run starts its count again. */
export const continuedWorkState = (parent: RunWorkState | undefined): RunWorkState | undefined =>
  parent && { ...structuredClone(parent), ...(parent.stalled ? { emptyEpochs: 0, stalled: false } : {}) }

export const PlanEditSchema = z.object({
  items: z.array(z.object({
    id: z.string().max(64).optional(),
    text: z.string().optional(),
    status: z.enum(['open', 'done', 'dropped']).optional(),
    evidenceIds: z.array(z.string().uuid()).max(8).optional(),
  }).strict()).optional(),
  rules: z.string().optional(),
})
export type PlanEdit = z.infer<typeof PlanEditSchema>

/**
 * Apply the agent's plan changes. A step with an id is updated; one without is
 * added. Long text is shortened, never refused. A full plan folds finished
 * steps away first; only when every kept step is open is a new one not added,
 * and the answer says so.
 */
export const applyPlanEdit = (state: RunWorkState, edit: PlanEdit): { state: RunWorkState; notes: string[] } => {
  const notes: string[] = []
  const plan = structuredClone(state.plan)
  let ticks = 0
  for (const change of edit.items ?? []) {
    const existing = change.id ? plan.items.find(item => item.id === change.id) : undefined
    if (change.id && !existing) { notes.push(`There is no step ${change.id}; nothing changed for it.`); continue }
    if (existing) {
      if (change.text) existing.text = bounded(change.text.trim(), PLAN_ITEM_CHARS)
      if (change.status && change.status !== existing.status) {
        if (change.status === 'done') ticks += 1
        existing.status = change.status
      }
      if (change.evidenceIds) existing.evidenceIds = [...new Set(change.evidenceIds)]
      continue
    }
    if (!change.text?.trim()) { notes.push('A new step needs its text.'); continue }
    while (plan.items.length >= MAX_PLAN_ITEMS) {
      const finished = plan.items.findIndex(item => item.status !== 'open')
      if (finished < 0) break
      plan.items.splice(finished, 1)
      plan.folded += 1
    }
    if (plan.items.length >= MAX_PLAN_ITEMS) {
      notes.push(`The plan holds ${MAX_PLAN_ITEMS} open steps; finish or drop some before adding more.`)
      continue
    }
    const status = change.status ?? 'open'
    if (status === 'done') ticks += 1
    plan.items.push({ id: `p${plan.nextId}`, text: bounded(change.text.trim(), PLAN_ITEM_CHARS), status,
      ...(change.evidenceIds ? { evidenceIds: [...new Set(change.evidenceIds)] } : {}) })
    plan.nextId += 1
  }
  if (edit.rules !== undefined) {
    const rules = bounded(edit.rules.trim(), PLAN_RULES_CHARS)
    if (rules) plan.rules = rules
    else delete plan.rules
  }
  return { state: { ...state, plan, epochTicks: state.epochTicks + ticks }, notes }
}
