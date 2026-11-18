import { z } from 'zod'

/**
 * The notices a person has dismissed in an organisation: a one-time line a
 * screen shows until its reader says they have seen it, and then never again,
 * on any device. A personal-only setting (`personal-only-settings.ts`): only
 * its owner writes it, at their own level, through the ordinary settings route.
 *
 * A notice is the screen's own name; the server keeps the names and never
 * reads them. The first is family Home's "Your parents have set some rules for
 * helpers" (`MEMBER_GUIDANCE_NOTICE`). See docs/standards/person-settings.md →
 * "Notices a person dismissed".
 */
export const DISMISSED_NOTICES_SETTING_KEY = 'person.dismissedNotices'

/** A notice's name: a short lower-case word, so a stored row stays small and plain. */
export const NoticeIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
export const DISMISSED_NOTICES_MAX = 32

export const DismissedNoticesSchema = z.object({
  notices: z.array(NoticeIdSchema).max(DISMISSED_NOTICES_MAX),
}).strict()
export type DismissedNotices = z.infer<typeof DismissedNoticesSchema>

/** That guidance the team's admins wrote applies to the reader (`guidanceForYou`). */
export const MEMBER_GUIDANCE_NOTICE = 'member-guidance'

/** A stored row, or nothing dismissed when there is none or it does not parse. */
export const parseDismissedNotices = (stored: unknown): DismissedNotices => {
  const parsed = DismissedNoticesSchema.safeParse(stored)
  return parsed.success ? { notices: [...new Set(parsed.data.notices)] } : { notices: [] }
}

/** The row with one more notice dismissed; the oldest goes when the row is full. */
export const withDismissedNotice = (current: DismissedNotices, notice: string): DismissedNotices => {
  if (current.notices.includes(notice)) return current
  return { notices: [...current.notices, notice].slice(-DISMISSED_NOTICES_MAX) }
}
