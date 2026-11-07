import { z } from 'zod'
import { PaginationMetaSchema } from '@nessie/executor-protocol/api'

/** Recipient consent, delivery outcomes and public unsubscribe contracts. */
/** Why a person left, as the public page asks it. */
export const NEWSLETTER_UNSUBSCRIBE_REASONS = [
  'notInterested', 'tooMany', 'neverSignedUp', 'notRelevant', 'other',
] as const
export const NewsletterUnsubscribeReasonSchema = z.enum(NEWSLETTER_UNSUBSCRIBE_REASONS)
export type NewsletterUnsubscribeReason = z.infer<typeof NewsletterUnsubscribeReasonSchema>

/** Leaving one list, or every newsletter the team sends. */
export const NewsletterUnsubscribeScopeSchema = z.enum(['list', 'all'])
export type NewsletterUnsubscribeScope = z.infer<typeof NewsletterUnsubscribeScopeSchema>

/**
 * What became of one recipient. `waiting` and `failed` are the send's own
 * (not sent yet; the mail server did not take it); the rest are what the
 * person did. Clicked implies opened; the worst news wins.
 */
export const NEWSLETTER_RECIPIENT_OUTCOMES = [
  'waiting', 'failed', 'unopened', 'opened', 'clicked', 'bounced', 'unsubscribed',
] as const
export const NewsletterRecipientOutcomeSchema = z.enum(NEWSLETTER_RECIPIENT_OUTCOMES)
export type NewsletterRecipientOutcome = z.infer<typeof NewsletterRecipientOutcomeSchema>

/** The report's recipients strip: everyone, or one outcome. `opened` includes clicked. */
export const NEWSLETTER_RECIPIENT_FILTERS = ['all', 'opened', 'unopened', 'clicked', 'bounced', 'unsubscribed'] as const
export const NewsletterRecipientFilterSchema = z.enum(NEWSLETTER_RECIPIENT_FILTERS)
export type NewsletterRecipientFilter = z.infer<typeof NewsletterRecipientFilterSchema>


/**
 * Whether a person may be sent marketing, as the CRM holds it
 * (docs/plans/2026-10-16-newsletter-signup-forms.md → "Revision 2").
 * `not_confirmed`: never confirmed — the default for imported people and for a
 * signup whose link is not pressed yet. `confirmed`: they pressed the link in
 * the confirmation email, or a colleague recorded consent they hold, with a
 * reason. `declined`: they unsubscribed from every newsletter or asked not to
 * be written to; the CRM's do-not-contact authority holds it too.
 */
export const NEWSLETTER_CONSENT_STATES = ['not_confirmed', 'confirmed', 'declined'] as const
export const NewsletterConsentStateSchema = z.enum(NEWSLETTER_CONSENT_STATES)
export type NewsletterConsentState = z.infer<typeof NewsletterConsentStateSchema>

/** What moved the consent last: the person's own act on a form or a page, an import, or a colleague. */
export const NEWSLETTER_CONSENT_SOURCES = [
  'signup_form', 'contact_form', 'unsubscribe', 'resubscribe', 'import', 'manual',
] as const
export const NewsletterConsentSourceSchema = z.enum(NEWSLETTER_CONSENT_SOURCES)
export type NewsletterConsentSource = z.infer<typeof NewsletterConsentSourceSchema>

export const NewsletterConsentSchema = z.object({
  /** When it was last set; null when the CRM holds the default and nobody ever set it. */
  at: z.string().datetime().nullable(),
  source: NewsletterConsentSourceSchema.nullable(),
  state: NewsletterConsentStateSchema,
}).strict()
export type NewsletterConsent = z.infer<typeof NewsletterConsentSchema>

/** A colleague setting consent as themselves; `confirmed` needs where the consent came from. */
export const NewsletterConsentUpdateSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  state: NewsletterConsentStateSchema,
}).strict().refine((update) => update.state !== 'confirmed' || Boolean(update.reason?.trim()),
  'Say where the consent came from.')
export type NewsletterConsentUpdate = z.infer<typeof NewsletterConsentUpdateSchema>


/** The CRM record a recipient is, as the Contacts pages address one. */
export const NewsletterRecordRefSchema = z.object({
  provider: z.enum(['deepcrm', 'hubspot']),
  recordId: z.string(),
  /** The team as the record's address names it: the CRM's own team id where it has one. */
  teamKey: z.string(),
}).strict()
export type NewsletterRecordRef = z.infer<typeof NewsletterRecordRefSchema>

export const NewsletterRecipientSchema = z.object({
  bounce: z.enum(['hard', 'soft']).nullable(),
  clicks: z.number().int().nonnegative(),
  email: z.string(),
  /** Why it failed or bounced, in the mail server's words. */
  failure: z.string().nullable(),
  id: z.string().uuid(),
  lastActivityAt: z.string().datetime().nullable(),
  /** The name the email was addressed to on the day; the record is the person. */
  name: z.string(),
  opens: z.number().int().nonnegative(),
  outcome: NewsletterRecipientOutcomeSchema,
  record: NewsletterRecordRefSchema,
  unsubscribe: z.object({
    reason: NewsletterUnsubscribeReasonSchema.nullable(),
    scope: NewsletterUnsubscribeScopeSchema,
  }).strict().nullable(),
}).strict()
export type NewsletterRecipient = z.infer<typeof NewsletterRecipientSchema>

/**
 * What a recipient's `failure` holds when the sender settled the row and no
 * mail server said anything; the admin words each. Anything else in `failure`
 * is a mail server's own reply.
 */
export const NEWSLETTER_SEND_FAILURES = {
  /** The address could not be written into a message at all. */
  addressInvalid: 'NEWSLETTER_ADDRESS_INVALID',
  /** The connection to the mail server broke while this email was being offered, on two attempts; nothing left. */
  connectionLost: 'NEWSLETTER_CONNECTION_LOST',
  /** The email was handed over and no answer came back, so it is never sent again. */
  outcomeUnknown: 'NEWSLETTER_OUTCOME_UNKNOWN',
} as const
export type NewsletterSendFailure = (typeof NEWSLETTER_SEND_FAILURES)[keyof typeof NEWSLETTER_SEND_FAILURES]

export const NewsletterRecipientQuerySchema = z.object({
  cursor: z.string().optional(),
  filter: NewsletterRecipientFilterSchema.default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(200).optional(),
}).strict()
export type NewsletterRecipientQuery = z.infer<typeof NewsletterRecipientQuerySchema>

export const NewsletterRecipientPageSchema = z.object({
  meta: PaginationMetaSchema,
  rows: z.array(NewsletterRecipientSchema),
}).strict()
export type NewsletterRecipientPage = z.infer<typeof NewsletterRecipientPageSchema>


/** What the newsletters know about one CRM record: where it stands, and what it last did. */
export const NewsletterRecordStandingSchema = z.object({
  /** Whether they may be sent marketing, as the CRM holds it; null when the CRM could not say. */
  consent: NewsletterConsentSchema.nullable(),
  recent: z.array(z.object({
    campaignId: z.string().uuid(),
    name: z.string(),
    outcome: NewsletterRecipientOutcomeSchema,
    sentAt: z.string().datetime().nullable(),
  }).strict()),
  /** Why newsletters skip this person's address; empty when they do not. */
  skipped: z.array(z.object({
    at: z.string().datetime(),
    email: z.string(),
    id: z.string().uuid(),
    kind: z.enum(['unsubscribed', 'bounced']),
    /** The list a list-wide unsubscribe is from; null for every newsletter and for a bounce. */
    list: z.object({ id: z.string().uuid(), name: z.string() }).strict().nullable(),
    reason: NewsletterUnsubscribeReasonSchema.nullable(),
  }).strict()),
}).strict()
export type NewsletterRecordStanding = z.infer<typeof NewsletterRecordStandingSchema>

/** What the public unsubscribe page is told: only what the email's own recipient already knows. */
export const NewsletterPublicUnsubscribeSchema = z.object({
  email: z.string(),
  /** Whether newsletters reach this address now, and if not, how far the stop goes. */
  scope: NewsletterUnsubscribeScopeSchema.nullable(),
  teamName: z.string(),
}).strict()
export type NewsletterPublicUnsubscribe = z.infer<typeof NewsletterPublicUnsubscribeSchema>

export const NewsletterPublicUnsubscribeRequestSchema = z.object({
  reason: NewsletterUnsubscribeReasonSchema.nullable(),
  scope: NewsletterUnsubscribeScopeSchema,
}).strict()
export type NewsletterPublicUnsubscribeRequest = z.infer<typeof NewsletterPublicUnsubscribeRequestSchema>
