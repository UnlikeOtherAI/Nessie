// Kept apart from `newsletter.ts` so the internal event catalogue, which names
// the event and bounds its payload, reads these two constants and not the
// campaign schemas (and, through the email document, the font catalogue).
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

export const NEWSLETTER_LIMITS = {
  fromNameCharacters: 100,
  nameCharacters: 120,
  postalAddressCharacters: 500,
  previewTextCharacters: 200,
  subjectCharacters: 200,
  templateNameCharacters: 120,
  templatesPerTeam: 100,
  /** The stored email, as JSON. */
  contentBytes: 512_000,
} as const

/** The internal event a follow-up agent is woken by (`internal-events/newsletter-activity.ts`). */
export const NEWSLETTER_ACTIVITY_EVENT = 'newsletter.activity'
