import { z } from 'zod'

/**
 * Time a person marked themselves away: a personal-only setting holding a
 * short list of stretches (docs/standards/team-calendar.md → "Working hours
 * and time off"). It is Nessie's own data, so it works for a person with no
 * calendar connected and for a calendar that can only be read. It carries no
 * reason: the team sees "Away" and nothing more.
 */

/** The person's own row in the settings cascade, at the personal level. */
export const TIME_OFF_SETTING_KEY = 'person.timeOff'

/** The most stretches one person keeps; the list is theirs to tidy. */
export const TIME_OFF_MAX_ENTRIES = 50
/** The longest one stretch: a year. */
export const TIME_OFF_MAX_DAYS = 366

const DAY_MS = 24 * 60 * 60 * 1000

export const TimeOffEntrySchema = z.object({
  /** Names the stretch in its owner's list; never shown to anybody else. */
  id: z.string().regex(/^[a-z0-9-]{6,40}$/u),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }),
}).strict().superRefine((value, context) => {
  const span = Date.parse(value.end) - Date.parse(value.start)
  if (!(span > 0)) {
    context.addIssue({ code: 'custom', message: 'Time off must end after it starts.', path: ['end'] })
  } else if (span > TIME_OFF_MAX_DAYS * DAY_MS) {
    context.addIssue({ code: 'custom', message: `Time off is at most ${TIME_OFF_MAX_DAYS} days.`, path: ['end'] })
  }
})
export type TimeOffEntry = z.infer<typeof TimeOffEntrySchema>

export const TimeOffSchema = z.object({
  entries: z.array(TimeOffEntrySchema).max(TIME_OFF_MAX_ENTRIES),
}).strict().refine(
  (value) => new Set(value.entries.map((entry) => entry.id)).size === value.entries.length,
  { message: 'DUPLICATE_ID', path: ['entries'] },
)
export type TimeOff = z.infer<typeof TimeOffSchema>

/** A stored value as stretches; none when there is no row or it does not parse. */
export const parseTimeOff = (stored: unknown): TimeOffEntry[] => {
  const parsed = TimeOffSchema.safeParse(stored)
  return parsed.success ? parsed.data.entries : []
}

/** The stretches that touch `[from, to)`, earliest first. */
export const timeOffWithin = (entries: readonly TimeOffEntry[], from: Date, to: Date): TimeOffEntry[] =>
  entries
    .filter((entry) => Date.parse(entry.start) < to.getTime() && Date.parse(entry.end) > from.getTime())
    .sort((left, right) => Date.parse(left.start) - Date.parse(right.start))

/**
 * The list with one stretch added: stretches that ended more than a week
 * before `now` are dropped first, so the list tidies itself and the cap is
 * about time still ahead.
 */
export const withTimeOffAdded = (entries: readonly TimeOffEntry[], entry: TimeOffEntry, now: Date): TimeOffEntry[] => [
  ...entries.filter((existing) => existing.id !== entry.id && Date.parse(existing.end) > now.getTime() - 7 * DAY_MS),
  entry,
].sort((left, right) => Date.parse(left.start) - Date.parse(right.start))
