import { EXECUTOR_TERMINAL_SCROLLBACK } from '@nessie/schemas'
import { argumentsFor, invalidArguments } from './bridge-tools.js'
import { readSessionScreen, sessionScreenPage } from './session-view.js'
import type { CodingSessionMeta } from './types.js'
import type { CodingSessionPaths } from './session-files.js'

/** Called only after the bridge resolves the session through its owner gate. */
export const readTerminalPage = async (paths: CodingSessionPaths, meta: CodingSessionMeta, value: unknown) => {
  const args = argumentsFor(value, ['sessionId', 'scrollOffset'])
  const offset = args.scrollOffset ?? 0
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > EXECUTOR_TERMINAL_SCROLLBACK) {
    return invalidArguments(`scrollOffset must be an integer from 0 to ${EXECUTOR_TERMINAL_SCROLLBACK}.`)
  }
  return sessionScreenPage(await readSessionScreen(paths, meta), offset)
}
