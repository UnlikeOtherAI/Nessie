/**
 * How a person left one browser's miniature: closed, or tucked into a pill.
 *
 * Kept per browser session, in this viewer's own storage. Closing it is "not
 * this one", never "never again": the next browser an agent opens arrives
 * with its miniature, and the Browser rail button stays the way back to this
 * one meanwhile. Storage can be unavailable (a private window, blocked site
 * data); then the choice simply lasts as long as the page.
 */
export type BrowserPipPreference = 'shown' | 'minimised' | 'closed'

const STORAGE_KEY = 'nessie.browserPip'
/** Sessions last minutes; a short list is all that is ever worth keeping. */
const MAX_REMEMBERED = 20

type Stored = Array<[sessionId: string, preference: Exclude<BrowserPipPreference, 'shown'>]>

const read = (): Stored => {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(value)
      ? value.filter((entry): entry is Stored[number] =>
        Array.isArray(entry) && typeof entry[0] === 'string'
          && (entry[1] === 'minimised' || entry[1] === 'closed'))
      : []
  } catch {
    return []
  }
}

export const readBrowserPipPreference = (sessionId: string): BrowserPipPreference =>
  read().find(([id]) => id === sessionId)?.[1] ?? 'shown'

export const writeBrowserPipPreference = (sessionId: string, preference: BrowserPipPreference): void => {
  const rest = read().filter(([id]) => id !== sessionId)
  const next: Stored = preference === 'shown' ? rest : [...rest, [sessionId, preference]]
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(-MAX_REMEMBERED)))
  } catch { /* the choice lasts as long as the page */ }
}
