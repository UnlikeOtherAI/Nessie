import { DEFAULT_BROWSER_HOMEPAGE } from '@nessie/schemas'

/**
 * The committed picture of the default start page, drawn under the play
 * button for a browser that has never run. Taken once from a headless
 * capture at the browser surface's 16:10 proportions; nothing captures or
 * stores it at runtime. A `new URL` rather than an import so Vite still
 * fingerprints it while a Node test can load this module.
 */
export const START_PAGE_GOOGLE_IMAGE = new URL('./start-page-google.png', import.meta.url).href

/**
 * What stands under the play button while no live browser is running — the
 * Browser column and canvas are never an empty rectangle.
 *
 * - The viewer's own last screenshot in the session, once there is one.
 * - The committed start-page picture for a browser that has never run here
 *   (no saved tabs), because its first live browser opens on that page — but
 *   only while the start page in force is the default Google page.
 * - Otherwise a plain surface: a page the picture is not of, or a tab whose
 *   capture produced no picture, shows its address and the play button.
 */
export type BrowserRestingSurface =
  | { kind: 'screenshot'; src: string }
  | { kind: 'start-page'; src: string }
  | { kind: 'plain' }

export const browserRestingSurface = (input: {
  /** The tab the reader is looking at, if the agent left any. */
  selected: { screenshotDataUrl: string | null } | null
  /** Whether the agent left any tabs in the session at all. */
  hasTabs: boolean
  /** Where a browser with no tabs to restore opens; unknown while loading. */
  startPage: string | null
}): BrowserRestingSurface => {
  if (input.selected?.screenshotDataUrl) {
    return { kind: 'screenshot', src: input.selected.screenshotDataUrl }
  }
  if (!input.hasTabs && input.startPage === DEFAULT_BROWSER_HOMEPAGE) {
    return { kind: 'start-page', src: START_PAGE_GOOGLE_IMAGE }
  }
  return { kind: 'plain' }
}
