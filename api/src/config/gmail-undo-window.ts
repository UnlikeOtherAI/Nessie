const DEFAULT_GMAIL_UNDO_WINDOW_MS = 15_000
const GMAIL_UNDO_WINDOW_ENV = 'NESSIE_GMAIL_UNDO_WINDOW_MS'

/**
 * Resolve the held-send delay once at each API entry boundary. Zero deliberately
 * disables the undo hold; negative, fractional, unsafe or malformed values are
 * configuration errors instead of silently turning a send into an immediate one.
 */
export const readGmailUndoWindowMs = (
  raw: string | undefined = process.env[GMAIL_UNDO_WINDOW_ENV],
): number => {
  if (raw === undefined) return DEFAULT_GMAIL_UNDO_WINDOW_MS
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${GMAIL_UNDO_WINDOW_ENV} must be a non-negative integer number of milliseconds (0 disables the undo hold).`)
  }
  const durationMs = Number(raw)
  if (!Number.isSafeInteger(durationMs)) {
    throw new Error(`${GMAIL_UNDO_WINDOW_ENV} must be a non-negative safe integer number of milliseconds (0 disables the undo hold).`)
  }
  return durationMs
}
