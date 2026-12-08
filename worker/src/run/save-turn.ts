// The turn a run is given to save its work before its context is condensed.
//
// When the measured request reaches the save line (`context-pressure.ts`), the
// run's next turn starts with one notice naming only the save tools it has
// loaded. That turn's tool results are shown as a handle and a short preview
// (the whole result is retained as evidence), and the condensation follows
// straight after. Nothing is refused: a read in the save turn still runs.
// See docs/standards/context-capacity.md.

import { CLIENTS_MESSAGE_PREPARE_TOOL_ID } from '@nessie/schemas'

/** What the save turn shows of a long result; the rest stays retained evidence. */
export const SAVE_TURN_PREVIEW_CHARS = 1_000
/** The save turn is asked to stay about this short; the real window bounds it. */
export const SAVE_TURN_OUTPUT_ADVICE_TOKENS = 2_000

/**
 * idle: working. saving: the notice is in place and this turn is the save
 * turn. condense: the save turn's batch closed; condense before the next call.
 */
export type SaveTurnState = { phase: 'idle' | 'saving' | 'condense'; condenseAfter: boolean }

export const IDLE_SAVE_TURN: SaveTurnState = { phase: 'idle', condenseAfter: false }

/** The save tools this run can call now, so the notice never names one it cannot. */
export const loadedSaveTools = (toolNames: readonly string[], workState: boolean) => ({
  plan: workState && toolNames.includes('context_view'),
  outboxPrepare: toolNames.includes(CLIENTS_MESSAGE_PREPARE_TOOL_ID),
})

export const saveTurnNotice = (tools: { plan: boolean; outboxPrepare: boolean }, condensed: boolean): string => {
  const steps = [
    ...(tools.outboxPrepare ? ['prepare every email you have finished writing with `clients_message_prepare`, '
      + 'one call per email, each with its `findings` and `evidence`'] : []),
    ...(tools.plan ? ['mark the plan steps you finished and add the ones still open with `context_view` '
      + 'action "plan"'] : []),
  ]
  return (condensed
    ? 'Your working context was just condensed to make room. '
    : 'Your working context is nearly full and older material will be condensed after this turn. ')
    + (steps.length ? `Save what is finished first: ${steps.join('; ')}. ` : '')
    + `Keep this turn short, about ${SAVE_TURN_OUTPUT_ADVICE_TOKENS.toLocaleString('en-US')} tokens. `
    + 'Reads in this turn still run, but you see only a handle and the first '
    + `${SAVE_TURN_PREVIEW_CHARS.toLocaleString('en-US')} characters of each result; the whole result is kept, `
    + 'and `context_view` action "evidence" with its evidenceId reads it. Your work log and plan stay beside '
    + 'the condensed notes, so after this you can rely on them instead of reading the same pages again.'
}

/** A long result in the save turn: its handle first, when it was fetched, and a short preview. */
export const saveTurnPreview = (output: string, evidenceRef: string, fetchedAt: Date): string =>
  output.length <= SAVE_TURN_PREVIEW_CHARS ? output
    : `[Save turn: the first ${SAVE_TURN_PREVIEW_CHARS.toLocaleString('en-US')} of `
      + `${output.length.toLocaleString('en-US')} characters, fetched ${fetchedAt.toISOString()}. `
      + `The whole result is kept as evidence ${evidenceRef}.]\n${output.slice(0, SAVE_TURN_PREVIEW_CHARS)}`
