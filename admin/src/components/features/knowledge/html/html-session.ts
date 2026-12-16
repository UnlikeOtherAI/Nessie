/** One saved version of the file together with its text: the two never travel apart. */
export type HtmlVersionText = { id: string; versionNumber?: number; draftRevision?: number; text: string }

export const fileRevisionKey = (version: { id: string; draftRevision?: number }): string =>
  `${version.id}:${version.draftRevision ?? 0}`

export type HtmlSession = {
  /** What the workbench shows as saved, and the version a save builds on. */
  shown: HtmlVersionText | null
  /** Versions this viewer has already moved on from; a listing that still names one is behind. */
  passed: ReadonlySet<string>
}

export const emptyHtmlSession: HtmlSession = { shown: null, passed: new Set() }

const moveTo = (session: HtmlSession, next: HtmlVersionText): HtmlSession => ({
  shown: next,
  passed: session.shown ? new Set([...session.passed, fileRevisionKey(session.shown)]) : session.passed,
})

/**
 * A version's text finished downloading. The workbench takes it at once, unless
 * the viewer has already moved past that version by saving a newer one itself;
 * what the person typed meanwhile goes on top of it (`html-merge.ts`).
 */
export const adoptHtmlVersion = (session: HtmlSession, arrived: HtmlVersionText): HtmlSession => {
  if (!session.shown) return moveTo(session, arrived)
  const arrivedKey = fileRevisionKey(arrived)
  if (arrivedKey === fileRevisionKey(session.shown) || session.passed.has(arrivedKey)) return session
  return moveTo(session, arrived)
}

/** The viewer saved this version itself, so it already holds its text. */
export const ownHtmlVersion = (session: HtmlSession, saved: HtmlVersionText): HtmlSession => moveTo(session, saved)
