/**
 * What the Calendar page's address can name, read without a router so it is
 * tested as plain values: the view and the people.
 */

export const CALENDAR_VIEWS = ['day', 'week', 'month'] as const
export type CalendarView = (typeof CALENDAR_VIEWS)[number]

/** How long a meeting to find time for, in minutes. */
export const MEETING_LENGTHS = ['30', '60', '120'] as const
export type MeetingLength = (typeof MEETING_LENGTHS)[number]
/** The length the page opens on; the address names a length only when it is another. */
export const DEFAULT_MEETING_LENGTH: MeetingLength = '60'

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/**
 * The people an address names, lower-cased and without repeats. Null when it
 * names nobody that could be a person, which means everyone: a hand-edited or
 * stale `?people=` shows the whole team rather than an empty page.
 */
export const peopleOfParam = (raw: string | null): string[] | null => {
  const ids = [...new Set((raw ?? '').split(',').map((id) => id.trim().toLowerCase()).filter((id) => USER_ID.test(id)))]
  return ids.length > 0 ? ids : null
}

/** The addresses a guests field holds: split on commas, semicolons and white space, each once. */
export const guestAddressesOf = (text: string): string[] => {
  const seen = new Set<string>()
  return text.split(/[\s,;]+/u).map((part) => part.trim()).filter((part) => {
    const key = part.toLowerCase()
    if (!part || seen.has(key)) return false
    seen.add(key)
    return true
  })
}
