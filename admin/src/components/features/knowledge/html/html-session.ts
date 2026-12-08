/** One saved version of the file together with its text: the two never travel apart. */
export type HtmlVersionText = { id: string; versionNumber?: number; text: string }

export type HtmlSession = {
  /** What the workbench shows as saved, and the version a save builds on. */
  shown: HtmlVersionText | null
  /** Versions this viewer has already moved on from; a listing that still names one is behind. */
  passed: ReadonlySet<string>
}

export const emptyHtmlSession: HtmlSession = { shown: null, passed: new Set() }

const moveTo = (session: HtmlSession, next: HtmlVersionText): HtmlSession => ({
  shown: next,
  passed: session.shown ? new Set([...session.passed, session.shown.id]) : session.passed,
})

/**
 * A version's text finished downloading. The workbench takes it unless the
 * person has unsaved work, which keeps the version it started from, or the
 * viewer has already moved past that version by saving a newer one itself.
 */
export const adoptHtmlVersion = (session: HtmlSession, arrived: HtmlVersionText, busy: boolean): HtmlSession => {
  if (!session.shown) return moveTo(session, arrived)
  if (busy || arrived.id === session.shown.id || session.passed.has(arrived.id)) return session
  return moveTo(session, arrived)
}

/** The viewer saved this version itself, so it already holds its text. */
export const ownHtmlVersion = (session: HtmlSession, saved: HtmlVersionText): HtmlSession => moveTo(session, saved)
