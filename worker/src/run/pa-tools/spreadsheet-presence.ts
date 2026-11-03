import { SPREADSHEET_LIMITS, type CollabDetail, type SpreadsheetSelection } from '@nessie/schemas'

import type { AgentPresenceLocation, AgentPresencePublisher } from './collaboration-presence.js'

/**
 * An agent editing a spreadsheet looks like a person editing a spreadsheet.
 *
 * Not decoration. A person watching a document they care about needs to see
 * *where* an agent is working and *what it is about to put there* before the
 * value changes under them — that is the whole of the case for having no
 * approval gate on these writes. So an agent publishes the same frames on the
 * same lane a browser does: a selection on the range it is reading or about to
 * write, a cursor at its top-left, and — for a small write — a short draft
 * choreography, one cell at a time, before the batch lands.
 *
 * The choreography is **bounded and honest**. It is skipped entirely above
 * `DRAFT_CELL_LIMIT` cells, and the whole sequence is capped at
 * `DRAFT_BUDGET_MS`, because a five-thousand-cell write must not spend a
 * minute pretending to type. What a person sees is either the real
 * cell-by-cell approach to a small edit, or a selection and then the result —
 * never a fabricated typing animation over work that did not happen that way.
 *
 * docs/plans/2026-09-15-spreadsheets-ironcalc/agent-tools.md §Agent presence
 */

/** Above this, a write announces its range and then simply lands. */
export const DRAFT_CELL_LIMIT = 20
export const DRAFT_STEP_MS = 120
export const DRAFT_BUDGET_MS = 2_500

export type PresenceFrame = {
  clientId: string
  sheet: number
  selection: SpreadsheetSelection
  cursor: { r: number; c: number } | null
  draft: { r: number; c: number; text: string } | null
  ts: string
}

export type AgentPresencePlan = {
  /** The frame published as soon as the tool knows what it is touching. */
  arrival: PresenceFrame
  /** Cell-by-cell drafts, in order, each `delayMs` after the previous frame. */
  drafts: { frame: PresenceFrame; delayMs: number }[]
  /** Published after the batch is acknowledged: selection kept, draft cleared. */
  settled: PresenceFrame
}

export type PresencePlanInput = {
  clientId: string
  sheet: number
  selection: SpreadsheetSelection
  /** Row-major, anchored at the selection's top-left. Absent for a read. */
  rows?: readonly (readonly (string | number | boolean | null)[])[]
  now: Date
}

const cellText = (value: string | number | boolean | null | undefined): string =>
  value === null || value === undefined
    ? ''
    : String(value).slice(0, SPREADSHEET_LIMITS.maxDraftChars)

/**
 * A pure function, tested on its own, because every interesting property of the
 * choreography is a property of the *plan* — the order, the cap, the budget,
 * the cleared draft at the end — and none of them is worth a realtime transport
 * to assert.
 */
export const planAgentPresence = (input: PresencePlanInput): AgentPresencePlan => {
  const base = {
    clientId: input.clientId,
    sheet: input.sheet,
    selection: input.selection,
    cursor: { r: input.selection.r0, c: input.selection.c0 },
    ts: input.now.toISOString(),
  }
  const arrival: PresenceFrame = { ...base, draft: null }

  const cells = input.rows
    ? input.rows.reduce((total, row) => total + row.length, 0)
    : 0
  const drafts: AgentPresencePlan['drafts'] = []
  if (input.rows && cells > 0 && cells <= DRAFT_CELL_LIMIT) {
    // The budget, not the count, is the real bound: twenty cells at 120 ms is
    // 2.4 s, and a slower step would otherwise stretch a run's wall clock for
    // the sake of an animation.
    const step = Math.max(1, Math.min(DRAFT_STEP_MS, Math.floor(DRAFT_BUDGET_MS / cells)))
    let elapsed = 0
    for (const [rowOffset, row] of input.rows.entries()) {
      for (const [columnOffset, value] of row.entries()) {
        if (elapsed + step > DRAFT_BUDGET_MS) break
        elapsed += step
        drafts.push({
          delayMs: step,
          frame: {
            ...base,
            draft: {
              r: input.selection.r0 + rowOffset,
              c: input.selection.c0 + columnOffset,
              text: cellText(value),
            },
          },
        })
      }
    }
  }

  return { arrival, drafts, settled: { ...base, draft: null } }
}

/** A planned frame as the shared publisher's location: the cells anchor, in the tool's mode. */
const locationOf = (frame: PresenceFrame, mode: 'reading' | 'writing'): AgentPresenceLocation => ({
  mode,
  anchor: { kind: 'cells', sheet: frame.sheet, selection: frame.selection, cursor: frame.cursor },
})

const detailOf = (frame: PresenceFrame): CollabDetail => ({ surface: 'spreadsheet', draft: frame.draft })

export type SpreadsheetPresence = {
  /** The tool is looking at, or about to write, this range; a small write drafts cell by cell. */
  announce: (input: Omit<PresencePlanInput, 'now' | 'clientId'>) => Promise<void>
  /** The batch landed: keep the selection, drop the draft. */
  settle: (input: Omit<PresencePlanInput, 'now' | 'clientId' | 'rows'>) => Promise<void>
}

// Deliberately NOT unref'd. An awaited sleep has to hold the event loop open:
// unref'd, the loop can drain while this promise is still pending, and then the
// caller's `await` never returns. In a worker that is a tool call that stops
// mid-choreography; under `node --test` it is the whole file reported as
// `cancelledByParent` with no location, which is how this reached CI three
// times while passing locally, where other pending work kept the loop alive.
// The total is bounded by DRAFT_BUDGET_MS, so nothing waits long.
const sleepFor = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
 * The spreadsheet's own choreography over the shared publisher: the plan
 * decides the frames, the collaboration layer sends them. A read tool is
 * `reading`, a write tool `writing` — what the tool structurally does.
 */
export const createSpreadsheetPresence = (
  publisher: AgentPresencePublisher,
  options: { mode: 'reading' | 'writing'; sleep?: (ms: number) => Promise<void>; now?: () => Date },
): SpreadsheetPresence => {
  const sleep = options.sleep ?? sleepFor
  const now = options.now ?? (() => new Date())
  return {
    announce: async (input) => {
      const planned = planAgentPresence({ ...input, clientId: '', now: now() })
      await publisher.announce(locationOf(planned.arrival, options.mode), detailOf(planned.arrival))
      for (const step of planned.drafts) {
        await sleep(step.delayMs)
        await publisher.announce(locationOf(step.frame, options.mode), detailOf(step.frame))
      }
    },
    settle: async (input) => {
      const planned = planAgentPresence({ ...input, clientId: '', now: now() })
      await publisher.settle(locationOf(planned.settled, options.mode))
    },
  }
}

