/**
 * Teardown for a test that mounted `ThemeProvider`.
 *
 * The theme reads go through the app's own query client, not the test's, and
 * its queries keep a thirty-minute cache timer that holds `node --test` open
 * long after the tests have passed. A read still in flight re-arms that timer
 * when it settles, so it is cancelled and awaited before the cache is emptied.
 *
 * Imported here rather than at the top of the file: by the time a test tears
 * down, `ThemeProvider` has already loaded the module with its DOM in place.
 */
export const retireAppQueryClient = async (): Promise<void> => {
  const { adminQueryClient } = await import('../../src/providers/QueryProvider.js')
  await adminQueryClient.cancelQueries()
  adminQueryClient.clear()
}
