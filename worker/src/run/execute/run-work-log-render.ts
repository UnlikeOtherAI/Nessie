// What the model reads of its work log and plan: one bounded block rebuilt at
// each condensation, the plan action's answer, and the paged log.
// See docs/standards/working-context.md#work-log-and-plan.

import type { PlanItem, RunWorkState, WorkReceipt } from './run-work-state.js'

/** The block's shares of the condensation target, and their ceilings (about 4,500 and 3,000 tokens). */
const LOG_SHARE = 0.12
const PLAN_SHARE = 0.08
const LOG_MAX_CHARS = 18_000
const PLAN_MAX_CHARS = 12_000
export const WORK_LOG_PAGE = 16

export const WORK_STATE_BLOCK_PREFIX = 'work-state:'

const time = (iso: string): string => iso.slice(0, 16).replace('T', ' ')

const line = (receipt: WorkReceipt, runId: string): string => [
  `- ${receipt.kind === 'not_found' ? 'not available' : receipt.kind} ${receipt.targetKey}`,
  receipt.label ? ` "${receipt.label}"` : '',
  ` (${receipt.tool}`,
  receipt.evidenceId ? `, evidence ${receipt.evidenceId}` : '',
  receipt.runId !== runId ? `, earlier run ${receipt.runId}` : '',
  `, ${time(receipt.at)} UTC)`,
].join('')

/** Lines newest first, as many as fit; the rest are counted and left to `work_log`. */
const fitted = (title: string, lines: string[], room: number): string[] => {
  if (!lines.length || room <= title.length) return []
  const kept: string[] = [title]
  let used = title.length + 1
  for (const [index, next] of lines.entries()) {
    const fold = `- and ${lines.length - index} more; page them with context_view action "work_log"`
    if (used + next.length + 1 + fold.length > room) return [...kept, fold]
    kept.push(next)
    used += next.length + 1
  }
  return kept
}

const step = (item: PlanItem): string => `- [${item.status === 'done' ? 'x' : item.status === 'dropped' ? '-' : ' '}] `
  + `${item.id} ${item.text}${item.evidenceIds?.length ? ` (evidence ${item.evidenceIds.join(', ')})` : ''}`

export const renderPlan = (state: RunWorkState, room = PLAN_MAX_CHARS): string => {
  const { items, rules, folded } = state.plan
  const open = items.filter(item => item.status === 'open')
  const done = items.filter(item => item.status === 'done').length
  const dropped = items.length - open.length - done
  const head = `Plan: ${done} done, ${open.length} open${dropped ? `, ${dropped} dropped` : ''}`
    + `${folded ? `, ${folded} earlier finished steps folded away` : ''}.`
  if (!items.length && !rules && !folded) return 'Plan: no steps yet. Add them with context_view action "plan".'
  const ruleLines = rules ? ['Working rules:', rules] : []
  // Open steps first, so the next step is never the one folded away.
  const lines = [...open, ...items.filter(item => item.status !== 'open')].map(step)
  const body = fitted('Steps:', lines, room - head.length - ruleLines.join('\n').length - 2)
  return [head, ...body, ...ruleLines].join('\n')
}

/** The block a condensation places after the protected request, rebuilt only then. */
export const renderWorkStateBlock = (state: RunWorkState, input: { runId: string; targetTokens: number }): string => {
  const logRoom = Math.min(LOG_MAX_CHARS, Math.floor(input.targetTokens * LOG_SHARE * 4))
  const planRoom = Math.min(PLAN_MAX_CHARS, Math.floor(input.targetTokens * PLAN_SHARE * 4))
  const newest = [...state.receipts].reverse()
  const writes = newest.filter(receipt => receipt.kind === 'created' || receipt.kind === 'changed')
  const misses = newest.filter(receipt => receipt.kind === 'not_found')
  const reads = newest.filter(receipt => receipt.kind === 'read')
  const created = writes.filter(receipt => receipt.kind === 'created').length
  const intro = '[Work log and plan, kept by the platform from this run\'s tool results. They survive '
    + 'condensation and are the record of what was done; the condensed notes are only a summary. A repeat of '
    + 'a read below answers from its saved copy. Read a saved result with context_view action "evidence" and '
    + 'its evidenceId, page the whole log with action "work_log", and change the plan with action "plan".]'
  const summary = `Saved so far: ${created} created, ${writes.length - created} changed; `
    + `${reads.length} read, ${misses.length} not available.`
  let room = logRoom - intro.length - summary.length
  const sections: string[] = []
  for (const [title, lines] of [['Created or changed (newest first):', writes],
    ['Not available in this run:', misses], ['Read (newest first):', reads]] as const) {
    const part = fitted(title, lines.map(receipt => line(receipt, input.runId)), room)
    room -= part.join('\n').length + 1
    sections.push(...part)
  }
  return [intro, summary, ...sections, renderPlan(state, planRoom)].join('\n')
}

/** `context_view` action "work_log": the whole log, newest first, a page at a time. */
export const pageWorkLog = (state: RunWorkState, runId: string, cursor: number, limit = WORK_LOG_PAGE) => {
  const newest = [...state.receipts].reverse()
  const page = newest.slice(cursor, cursor + Math.min(limit, WORK_LOG_PAGE)).map(receipt => ({
    kind: receipt.kind, target: receipt.targetKey, tool: receipt.tool,
    ...(receipt.label ? { label: receipt.label } : {}),
    ...(receipt.evidenceId ? { evidenceId: receipt.evidenceId } : {}),
    ...(receipt.runId !== runId ? { earlierRunId: receipt.runId } : {}), at: receipt.at,
  }))
  const next = cursor + page.length
  return { entries: page, total: newest.length, nextCursor: next < newest.length ? String(next) : null }
}
