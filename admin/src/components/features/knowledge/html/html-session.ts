import { htmlDraftRevision } from '@nessie/schemas'

/** One saved version of the file together with its text: the two never travel apart. */
export type HtmlVersionText = { id: string; versionNumber?: number; draftRevision?: number; text: string }

/** The same name a draft gives the revision it was saved as. */
export const fileRevisionKey = htmlDraftRevision

type VersionRevision = Omit<HtmlVersionText, 'text'>

/** Version numbers order publications and draft revisions order edits, including retained forks. */
export const isOlderHtmlRevision = (candidate: VersionRevision, current: VersionRevision): boolean => {
  if (candidate.id !== current.id) {
    if (candidate.versionNumber === undefined || current.versionNumber === undefined) return false
    if (candidate.versionNumber !== current.versionNumber) return candidate.versionNumber < current.versionNumber
  }
  return (candidate.draftRevision ?? 0) < (current.draftRevision ?? 0)
}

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
  if (arrivedKey === fileRevisionKey(session.shown) || session.passed.has(arrivedKey)
    || isOlderHtmlRevision(arrived, session.shown)) return session
  return moveTo(session, arrived)
}

/** The viewer saved this version itself, so it already holds its text. */
export const ownHtmlVersion = (session: HtmlSession, saved: HtmlVersionText): HtmlSession =>
  session.shown && isOlderHtmlRevision(saved, session.shown) ? session : moveTo(session, saved)
