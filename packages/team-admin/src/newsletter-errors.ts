import type { AuthorizedActionContext, ContactFormErrorCode, NewsletterErrorCode } from '@nessie/schemas'

/**
 * A refusal a newsletter function names (docs/standards/newsletter.md → "Who
 * may do what"), or by a contact form's (docs/standards/contact-forms.md). The
 * functions throw it and their callers — a route, an agent
 * tool — answer its code, so no rule is restated between them. `NOT_FOUND` and
 * `VALIDATION_ERROR` are the API's own words, for a row with no newsletter
 * code of its own and for input the contract's limits refuse.
 */
export type NewsletterRefusalCode = ContactFormErrorCode | NewsletterErrorCode | 'NOT_FOUND' | 'VALIDATION_ERROR'

/** Never 401: the admin's client reads that as an expired session and repeats the request. */
const STATUS: Record<NewsletterRefusalCode, number> = {
  CONTACT_FORM_FIELD_INVALID: 400,
  CONTACT_FORM_LIMIT: 409,
  CONTACT_FORM_LIST_NOT_CONSENTED: 409,
  CONTACT_FORM_NOT_ACCEPTING: 409,
  CONTACT_FORM_NOT_FOUND: 404,
  CONTACT_FORM_SUBMISSION_NOT_FOUND: 404,
  CONTACT_FORM_TOO_MANY: 429,
  NEWSLETTER_AGENT_NOT_ALLOWED: 409,
  NEWSLETTER_AUDIENCE_NOT_READY: 409,
  NEWSLETTER_CAMPAIGN_NOT_FOUND: 404,
  NEWSLETTER_CHALLENGE_FAILED: 400,
  NEWSLETTER_CHALLENGE_NOT_CONFIGURED: 409,
  NEWSLETTER_CONTENT_CONFLICT: 409,
  NEWSLETTER_FORM_FIELD_INVALID: 400,
  NEWSLETTER_FORM_LIMIT: 409,
  NEWSLETTER_FORM_NOT_ACCEPTING: 409,
  NEWSLETTER_FORM_NOT_FOUND: 404,
  NEWSLETTER_LIST_NOT_FOUND: 404,
  NEWSLETTER_NOBODY_TO_SEND_TO: 409,
  NEWSLETTER_NOT_DRAFT: 409,
  NEWSLETTER_NOT_READY: 409,
  NEWSLETTER_NOT_SCHEDULED: 409,
  NEWSLETTER_NOT_SENT: 409,
  NEWSLETTER_PICTURES_FOLDER_NOT_FOUND: 404,
  NEWSLETTER_PICTURE_UNAVAILABLE: 409,
  NEWSLETTER_SCHEDULE_IN_PAST: 400,
  NEWSLETTER_SENDER_UNAVAILABLE: 409,
  NEWSLETTER_SIGNUP_LINK_INVALID: 404,
  NEWSLETTER_SIGNUP_NOT_FOUND: 404,
  NEWSLETTER_SIGNUP_NOT_PENDING: 409,
  NEWSLETTER_SIGNUP_TOO_MANY: 429,
  NEWSLETTER_TEMPLATE_LIMIT: 409,
  NEWSLETTER_TEMPLATE_NAME_TAKEN: 409,
  NEWSLETTER_TEMPLATE_NOT_FOUND: 404,
  NEWSLETTER_TEST_NO_ADDRESS: 409,
  NEWSLETTER_UNSUBSCRIBE_LINK_INVALID: 404,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
}

export class NewsletterError extends Error {
  override readonly name = 'NewsletterError'
  readonly status: number

  constructor(
    readonly code: NewsletterRefusalCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.status = STATUS[code]
  }
}

export const newsletterCampaignNotFound = (): NewsletterError =>
  new NewsletterError('NEWSLETTER_CAMPAIGN_NOT_FOUND', 'Campaign not found')

/** The team a newsletter function acts in, and the person acting. */
export type NewsletterScope = { organizationId: string; teamId: string; userId: string;
  actorContext?: AuthorizedActionContext }

/**
 * The team alone, for a read that does not ask who is reading: a campaign, its
 * report and its recipients are the whole team's. A follow-up wake, which has
 * no person behind it, reads its campaign this way.
 */
export type NewsletterTeamScope = Pick<NewsletterScope, 'organizationId' | 'teamId'>
