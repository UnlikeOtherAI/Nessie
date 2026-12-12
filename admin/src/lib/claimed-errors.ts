/**
 * Errors a surface has already shown, so the app-wide mutation error toast
 * (`providers/QueryProvider.tsx`) stays quiet about them.
 *
 * The toast default fires inside the mutation's own failure, before the
 * caller's `catch` has run, so a control that reads its own error — the
 * `SaveStatus` line under a setting that saves as it changes — would say it
 * twice. The default therefore waits one tick, and whatever claimed the error
 * in the meantime owns it. A `WeakSet` holds nothing once the error is gone.
 */
const claimed = new WeakSet<object>()

export const claimError = (error: unknown): void => {
  if (error !== null && typeof error === 'object') claimed.add(error)
}

export const errorClaimed = (error: unknown): boolean =>
  error !== null && typeof error === 'object' && claimed.has(error)
