import { z } from 'zod'

import { defineInternalEvent } from '../internal-event-definition.js'
import { NEWSLETTER_ACTIVITY_EVENT as NEWSLETTER_ACTIVITY_EVENT_NAME, NEWSLETTER_LIMITS } from '../newsletter-limits.js'
import { NewsletterUnsubscribeReasonSchema, NewsletterUnsubscribeScopeSchema } from '../newsletter-recipient.js'

/**
 * What a campaign's recipients did since its follow-up agent was last told
 * (docs/standards/newsletter.md → "Follow-up"): one wake per batch, in the
 * campaign's own thread, fired by the `newsletter.follow-up` job for the
 * campaign's effective agent alone.
 */

/** The run's purpose. */
export const NEWSLETTER_FOLLOW_UP_PURPOSE = 'newsletter.follow_up'

/**
 * How many people and links one wake names. The rest are counted in `more`:
 * a payload is carried inline and has a byte limit, and a campaign may have
 * thousands of opens.
 */
export const NEWSLETTER_ACTIVITY_BOUNDS = { clicked: 20, links: 20, opened: 15, unsubscribed: 20 } as const

/** The longest a name, an address or a link's words are carried at; longer ones are cut. */
export const NEWSLETTER_ACTIVITY_TEXT = { email: 254, label: 120, name: 120, recordId: 200, url: 300 } as const

const personShape = {
  recipientId: z.string().uuid(),
  name: z.string().max(NEWSLETTER_ACTIVITY_TEXT.name),
  email: z.string().max(NEWSLETTER_ACTIVITY_TEXT.email),
  /** The CRM record the person is, as the CRM tools take it; null when the team's CRM connection is gone. */
  record: z.object({
    provider: z.enum(['deepcrm', 'hubspot']),
    recordId: z.string().max(NEWSLETTER_ACTIVITY_TEXT.recordId),
  }).strict().nullable(),
}

const PersonSchema = z.object(personShape).strict()
export type NewsletterActivityPerson = z.infer<typeof PersonSchema>

const count = z.number().int().nonnegative()

/** What the agent is told. Every list is bounded; `more` counts who is not named. */
export const NewsletterActivityPayloadSchema = z.object({
  campaign: z.object({
    id: z.string().uuid(),
    name: z.string().max(NEWSLETTER_LIMITS.nameCharacters),
    subject: z.string().max(NEWSLETTER_LIMITS.subjectCharacters),
    /** The contact list it went to, or null when the list is gone. */
    list: z.string().max(NEWSLETTER_ACTIVITY_TEXT.name).nullable(),
  }).strict(),
  /** The window this wake covers: after `since` (null: since the send) up to `until`. */
  since: z.string().datetime().nullable(),
  until: z.string().datetime(),
  /** People in the window: who clicked, who opened without clicking or leaving, who unsubscribed. */
  counts: z.object({ clicked: count, opened: count, unsubscribed: count }).strict(),
  /**
   * The links clicked in the window, most clicked first: `link` is the link's
   * place in the campaign's link table, `clicks` how often it was pressed.
   */
  links: z.array(z.object({
    link: count,
    label: z.string().max(NEWSLETTER_ACTIVITY_TEXT.label),
    url: z.string().max(NEWSLETTER_ACTIVITY_TEXT.url),
    clicks: count,
  }).strict()).max(NEWSLETTER_ACTIVITY_BOUNDS.links),
  /** Each with the `link` numbers they clicked. */
  clicked: z.array(z.object({ ...personShape, links: z.array(count).max(NEWSLETTER_ACTIVITY_BOUNDS.links) }).strict())
    .max(NEWSLETTER_ACTIVITY_BOUNDS.clicked),
  opened: z.array(PersonSchema).max(NEWSLETTER_ACTIVITY_BOUNDS.opened),
  unsubscribed: z.array(z.object({
    ...personShape,
    scope: NewsletterUnsubscribeScopeSchema,
    reason: NewsletterUnsubscribeReasonSchema.nullable(),
  }).strict()).max(NEWSLETTER_ACTIVITY_BOUNDS.unsubscribed),
  /** People of each kind this wake does not name. */
  more: z.object({ clicked: count, opened: count, unsubscribed: count }).strict(),
}).strict()
export type NewsletterActivityPayload = z.infer<typeof NewsletterActivityPayloadSchema>

/** What the delivery stores: the campaign, the window and the counts. Nobody's name or address. */
export const NewsletterActivitySummarySchema = z.object({
  campaignId: z.string().uuid(),
  since: z.string().datetime().nullable(),
  until: z.string().datetime(),
  clicked: count,
  opened: count,
  unsubscribed: count,
}).strict()
export type NewsletterActivitySummary = z.infer<typeof NewsletterActivitySummarySchema>

export const NEWSLETTER_ACTIVITY_INTERNAL_EVENT = defineInternalEvent({
  name: NEWSLETTER_ACTIVITY_EVENT_NAME,
  labelKey: 'internalEvents.newsletter.activity.label',
  descriptionKey: 'internalEvents.newsletter.activity.description',
  description: 'Wakes the agent with what the recipients of a newsletter campaign it follows up on did since it was '
    + 'last told: who clicked which link, who opened, who unsubscribed and why, in that campaign\'s own thread. '
    + 'Only the follow-up agent chosen in Clients › Newsletter is woken. Each list names a bounded number of '
    + 'people; `more` counts the rest, and newsletter_recipients_read lists them.',
  purpose: NEWSLETTER_FOLLOW_UP_PURPOSE,
  payloadSchema: NewsletterActivityPayloadSchema,
  summarySchema: NewsletterActivitySummarySchema,
  // Organisation-wide, and every fire names its one agent: who follows up is
  // decided per campaign, per list and per team, which no trigger scope holds.
  scope: null,
  threads: 'per_subject',
  subjectNoun: 'campaign',
  // The job behind a fire runs once per campaign per ten minutes, which is the
  // hour's limit; the day's bounds what a campaign somebody opens again and
  // again may cost. A limited fire leaves the campaign's cursor where it was,
  // so the next wake covers what it would have said.
  subjectWakeLimits: { perHour: 6, perDay: 48 },
  // Nothing in the payload was written outside the workspace: the campaign's
  // name, subject, list and links are the team's own, a recipient's name and
  // address are the team's CRM record as the sender read it, and the scope
  // and reason of an unsubscribe are server-checked enums. A recipient decides
  // only that something happened, never a word the agent reads. So the wake
  // holds the agent's own tools, which following up needs.
  trust: 'trusted',
  toolCategories: null,
  targetChannel: 'event_owned',
  config: {
    instructions: z.object({
      general: z.string().trim().min(1).max(4_000).describe('How to follow up on what recipients did.'),
    }).strict().optional().describe('Standing instructions, shown in every wake.'),
  },
  result: null,
  oneLivePerScope: false,
  skipReasons: {},
})
