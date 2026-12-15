import { releaseSessionsForRun, type CloudBrowserDeps } from '@nessie/browser-cloud'

/**
 * The API transaction transfers live owners to the continuation. The parked
 * run retains only expired/releasing owners: capture and stop them before the
 * continuation can reopen its saved tabs. Provider I/O stays outside the claim.
 */
export const prepareContinuationBrowserSessions = async (
  deps: CloudBrowserDeps | undefined,
  continuationOfRunId: string | null | undefined,
): Promise<void> => {
  if (!deps || !continuationOfRunId) return
  await releaseSessionsForRun(deps, { runId: continuationOfRunId, releasedBy: 'continuation_expired' })
}
