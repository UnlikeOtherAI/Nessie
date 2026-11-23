import { lazyDoorway } from '../../../hooks/lazy-doorway'

/**
 * The Chrome sign-in import dialog, loaded when a person first reaches for it.
 * One doorway for both places that open it: the agent's browser card and the
 * browser panel's idle face.
 */
export const ChromeCookieImportDialog = lazyDoorway(() =>
  import('./ChromeCookieImportDialog').then((module) => module.ChromeCookieImportDialog))
