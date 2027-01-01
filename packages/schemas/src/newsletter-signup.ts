import { z } from 'zod'

import { PaginationMetaSchema } from '@nessie/executor-protocol/api'
import { UiLanguageSchema } from './identity.js'
import {
  NewsletterChallengeProviderSchema,
  NewsletterConsentSourceSchema,
  NewsletterConsentStateSchema,
  NewsletterRecordRefSchema,
  NewsletterSenderSchema,
} from './newsletter.js'
import { PublicFormLocationSchema } from './public-form-location.js'

/**
 * Clients › Newsletter › Signup forms: the contract between the admin, the
 * API, the worker, the embed script and the hosted page
 * (docs/standards/newsletter-signup-forms.md).
 *
 * A form is a team's way of letting people put themselves on one of its
 * contact lists: a snippet pasted into a website, or a link shared from
 * anywhere. Whoever fills it in gets one confirmation email and joins the list
 * only after pressing the link in it (double opt-in, always). The people are
 * the CRM's: a signup is staged here only until a person of the team writes
 * the record, as an import row is, and then names that record by reference.
 */

export const NEWSLETTER_SIGNUP_LIMITS = {
  buttonCharacters: 40,
  /** A pending signup not confirmed within this many days is forgotten. */
  confirmationDays: 30,
  descriptionCharacters: 500,
  fieldHelpCharacters: 200,
  fieldLabelCharacters: 60,
  fieldOptionCharacters: 200,
  fieldOptions: 50,
  fieldsPerForm: 12,
  /** What a person may type into one field. */
  fieldValueCharacters: 500,
  formNameCharacters: 120,
  formsPerTeam: 50,
  messageCharacters: 300,
  redirectUrlCharacters: 2000,
  /** How many confirmed signups one settle request writes to the CRM. */
  settleBatch: 20,
  signupsPage: 50,
  titleCharacters: 120,
} as const

/**
 * What a field asks for. `email` is the one field every form has; `choice`
 * offers the options a CRM property has.
 */
export const NEWSLETTER_SIGNUP_FIELD_KINDS = ['email', 'text', 'phone', 'choice'] as const
export const NewsletterSignupFieldKindSchema = z.enum(NEWSLETTER_SIGNUP_FIELD_KINDS)
export type NewsletterSignupFieldKind = z.infer<typeof NewsletterSignupFieldKindSchema>

/**
 * How the embedded form is drawn: `classic` is a stacked card with its own
 * styles; `horizontal` puts the fields and the button on one row, for a
 * footer; `unstyled` brings no CSS at all and takes the site's own.
 */
export const NEWSLETTER_SIGNUP_FORM_STYLES = ['classic', 'horizontal', 'unstyled'] as const
export const NewsletterSignupFormStyleSchema = z.enum(NEWSLETTER_SIGNUP_FORM_STYLES)
export type NewsletterSignupFormStyle = z.infer<typeof NewsletterSignupFormStyleSchema>

/** The name a field's input posts under, Mailchimp-style: `EMAIL`, `FNAME`, `LNAME`, `PHONE`, `COMPANY`. */
export const NewsletterSignupTagSchema = z.string().regex(/^[A-Z][A-Z0-9_]{1,23}$/)
export type NewsletterSignupTag = z.infer<typeof NewsletterSignupTagSchema>

/** The tag the email field always has; the embed script and the public routes look for it by name. */
export const NEWSLETTER_SIGNUP_EMAIL_TAG = 'EMAIL'

export const NewsletterSignupFieldOptionSchema = z.object({
  label: z.string().trim().min(1).max(NEWSLETTER_SIGNUP_LIMITS.fieldOptionCharacters),
  /** The CRM option's own value. */
  value: z.string().min(1).max(NEWSLETTER_SIGNUP_LIMITS.fieldOptionCharacters),
}).strict()
export type NewsletterSignupFieldOption = z.infer<typeof NewsletterSignupFieldOptionSchema>

export const NewsletterSignupFieldSchema = z.object({
  help: z.string().trim().max(NEWSLETTER_SIGNUP_LIMITS.fieldHelpCharacters),
  kind: NewsletterSignupFieldKindSchema,
  label: z.string().trim().min(1).max(NEWSLETTER_SIGNUP_LIMITS.fieldLabelCharacters),
  /** For `choice`: what is offered. Empty for every other kind. */
  options: z.array(NewsletterSignupFieldOptionSchema).max(NEWSLETTER_SIGNUP_LIMITS.fieldOptions),
  /**
   * The CRM property the value is written to when the person is added. Two
   * fields may name one name property (a given and a family name); their
   * values are joined in field order.
   */
  propertyKey: z.string().min(1).max(200),
  required: z.boolean(),
  tag: NewsletterSignupTagSchema,
}).strict()
export type NewsletterSignupField = z.infer<typeof NewsletterSignupFieldSchema>

const emailFieldRule = (fields: readonly NewsletterSignupField[]): boolean => {
  const emails = fields.filter((field) => field.kind === 'email')
  return emails.length === 1 && emails[0]?.tag === NEWSLETTER_SIGNUP_EMAIL_TAG && emails[0].required
    && new Set(fields.map((field) => field.tag)).size === fields.length
    && fields.every((field) => (field.kind === 'choice' ? field.options.length > 0 : field.options.length === 0))
}

/** The fields in the order the form shows them: exactly one required email field, no tag twice. */
export const NewsletterSignupFieldsSchema = z.array(NewsletterSignupFieldSchema)
  .min(1).max(NEWSLETTER_SIGNUP_LIMITS.fieldsPerForm)
  .refine(emailFieldRule, 'A form has exactly one required EMAIL field, and no tag twice.')

/** What has become of the people who filled a form, for the table and the banner. */
export const NewsletterSignupCountsSchema = z.object({
  /** In the list: the CRM record is written and a member. */
  added: z.number().int().nonnegative(),
  /** The CRM would not take them; the row says why. */
  blocked: z.number().int().nonnegative(),
  /** Confirmed, and waiting for a person of the team to add them. */
  confirmed: z.number().int().nonnegative(),
  /** Confirmation email sent; the link not pressed yet. */
  pending: z.number().int().nonnegative(),
}).strict()
export type NewsletterSignupCounts = z.infer<typeof NewsletterSignupCountsSchema>

export const emptyNewsletterSignupCounts = (): NewsletterSignupCounts =>
  ({ added: 0, blocked: 0, confirmed: 0, pending: 0 })

/**
 * Where the form was seen live: the first website (its origin, such as
 * `https://nessie.works`) whose page loaded the embed script or sent a signup,
 * and when that page was last seen. Nessie's own hosted page and the admin
 * preview never count. Null until the snippet has run on some site. An
 * installed form is listed under Clients › Channels when its `channel` is on.
 */
export const NewsletterSignupInstallationSchema = z.object({
  firstSeenAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
  /**
   * Every origin the snippet has run on, in the order first seen. The first is
   * the one the channel is named after: an `Origin` header can be forged
   * outside a browser, so a later caller cannot rename the channel.
   */
  origins: z.array(z.string().url()).min(1).max(20),
}).strict()
export type NewsletterSignupInstallation = z.infer<typeof NewsletterSignupInstallationSchema>

/** Why a form is not taking signups right now: it names no list, or no mailbox can send its confirmation email. */
export const NewsletterSignupFormBlockSchema = z.enum(['noList', 'noSender'])
export type NewsletterSignupFormBlock = z.infer<typeof NewsletterSignupFormBlockSchema>

export const NewsletterSignupFormSchema = z.object({
  /** Null while the form takes signups. */
  blocked: NewsletterSignupFormBlockSchema.nullable(),
  buttonLabel: z.string(),
  /** Whether the team's managed challenge (Turnstile or hCaptcha, its own keys) stands before the button. */
  challenge: z.boolean(),
  /**
   * Whether the installed form is listed under Clients › Channels. Off by
   * default: a signup does not ask to be contacted, unlike a contact form.
   */
  channel: z.boolean(),
  counts: NewsletterSignupCountsSchema,
  createdAt: z.string().datetime(),
  description: z.string(),
  fields: NewsletterSignupFieldsSchema,
  id: z.string().uuid(),
  /** Where the snippet has run; null until it has run on some website. */
  installation: NewsletterSignupInstallationSchema.nullable(),
  /** The language the form's fixed words, its confirmation email and its pages are in. */
  language: UiLanguageSchema,
  /** The list people join; null when the list was deleted since. */
  listId: z.string().uuid().nullable(),
  /** The team's name for it; people see the title. */
  name: z.string(),
  /** Whether each signup keeps the sender's IP address itself, for `PUBLIC_FORM_IP_ADDRESS_KEPT_DAYS`. Off by default. */
  recordIpAddress: z.boolean(),
  /** Whether each signup records roughly where it came from, from the sender's address. Off by default. */
  recordLocation: z.boolean(),
  /** Where the confirmation link lands: a page on the team's own site, or Nessie's own when null. */
  redirectUrl: z.string().nullable(),
  /** The team mailbox the confirmation email is sent through; null when none is chosen, or the chosen one is gone. */
  sender: NewsletterSenderSchema.nullable(),
  style: NewsletterSignupFormStyleSchema,
  /** What the embedded form says after a submit, in place of the fields. Empty means the fixed words. */
  successMessage: z.string(),
  title: z.string(),
  updatedAt: z.string().datetime(),
}).strict()
export type NewsletterSignupForm = z.infer<typeof NewsletterSignupFormSchema>

export const NewsletterSignupFormsResponseSchema = z.object({
  forms: z.array(NewsletterSignupFormSchema).max(NEWSLETTER_SIGNUP_LIMITS.formsPerTeam),
}).strict()

const FormNameSchema = z.string().trim().min(1).max(NEWSLETTER_SIGNUP_LIMITS.formNameCharacters)

/** A redirect is a page on the web: `https`, or `http` for a site still being built. */
export const NewsletterSignupRedirectSchema = z.string().trim().max(NEWSLETTER_SIGNUP_LIMITS.redirectUrlCharacters)
  .refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' || url.protocol === 'http:'
    } catch {
      return false
    }
  }, 'A web address, starting with https://')

/**
 * A new form joins people to a list of its own unless the team picks an
 * existing one: with `listId` null the server creates a contact list named
 * after the form, so the form is the list's one source of contacts.
 */
export const NewsletterSignupFormCreateSchema = z.object({
  /** The form's words start in this language; the server fills title, button and the email field from it. */
  language: UiLanguageSchema,
  listId: z.string().uuid().nullable(),
  name: FormNameSchema,
}).strict()
export type NewsletterSignupFormCreate = z.infer<typeof NewsletterSignupFormCreateSchema>

/** Every setting saves on its own; the server checks `fields` against the CRM's properties as the caller reads them. */
export const NewsletterSignupFormUpdateSchema = z.object({
  buttonLabel: z.string().trim().min(1).max(NEWSLETTER_SIGNUP_LIMITS.buttonCharacters),
  challenge: z.boolean(),
  channel: z.boolean(),
  description: z.string().trim().max(NEWSLETTER_SIGNUP_LIMITS.descriptionCharacters),
  fields: NewsletterSignupFieldsSchema,
  language: UiLanguageSchema,
  listId: z.string().uuid(),
  name: FormNameSchema,
  recordIpAddress: z.boolean(),
  recordLocation: z.boolean(),
  redirectUrl: NewsletterSignupRedirectSchema.nullable(),
  senderConnectionId: z.string().uuid().nullable(),
  style: NewsletterSignupFormStyleSchema,
  successMessage: z.string().trim().max(NEWSLETTER_SIGNUP_LIMITS.messageCharacters),
  title: z.string().trim().min(1).max(NEWSLETTER_SIGNUP_LIMITS.titleCharacters),
}).strict().partial().refine((patch) => Object.keys(patch).length > 0, 'Nothing to change.')
export type NewsletterSignupFormUpdate = z.infer<typeof NewsletterSignupFormUpdateSchema>

/**
 * A CRM property a field may be written to, as the person reads the CRM:
 * what the import's column mapping offers, narrowed to what a form can ask a
 * stranger to type.
 */
export const NewsletterSignupPropertySchema = z.object({
  /** The CRM's email or phone identity, which is what a duplicate is found by. */
  identity: z.enum(['email', 'phone']).nullable(),
  /** The property a person's name is kept in; a `personal_name` takes a given and a family name joined. */
  isName: z.boolean(),
  key: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  options: z.array(NewsletterSignupFieldOptionSchema).max(NEWSLETTER_SIGNUP_LIMITS.fieldOptions),
  type: z.enum(['text', 'personal_name', 'email', 'phone', 'enum']),
}).strict()
export type NewsletterSignupProperty = z.infer<typeof NewsletterSignupPropertySchema>

export const NewsletterSignupPropertiesResponseSchema = z.object({
  properties: z.array(NewsletterSignupPropertySchema),
}).strict()

/** The kind of field a property is asked for as. */
export const newsletterSignupFieldKindFor = (
  property: Pick<NewsletterSignupProperty, 'type'>,
): NewsletterSignupFieldKind =>
  property.type === 'email' ? 'email' : property.type === 'phone' ? 'phone' : property.type === 'enum' ? 'choice' : 'text'

/**
 * Where one signup stands. `pending`: the confirmation email went, the link
 * is not pressed. `confirmed`: pressed; the worker is writing the CRM record
 * and the list. `added`: written and on the list. `blocked`: the CRM refused
 * the write; `blockedCode` says why. `expired`: never confirmed in time.
 */
export const NEWSLETTER_SIGNUP_STATES = ['pending', 'confirmed', 'added', 'blocked', 'expired'] as const
export const NewsletterSignupStateSchema = z.enum(NEWSLETTER_SIGNUP_STATES)
export type NewsletterSignupState = z.infer<typeof NewsletterSignupStateSchema>

/** Where the form was filled in: the pasted snippet on a site, or Nessie's own hosted page. */
export const NewsletterSignupSourceSchema = z.enum(['embed', 'hosted'])
export type NewsletterSignupSource = z.infer<typeof NewsletterSignupSourceSchema>

/**
 * Why the CRM did not take a signup. `approvalRequired` and `denied` are the
 * CRM's own refusals; `invalid` is a value the CRM would not accept;
 * `duplicate` means two records already carry the address; `noList` means the
 * form's list is gone; `unavailable` means the CRM would not answer for a day.
 */
export const NEWSLETTER_SIGNUP_BLOCKS = [
  'approvalRequired', 'denied', 'duplicate', 'invalid', 'noList', 'unavailable',
] as const
export const NewsletterSignupBlockSchema = z.enum(NEWSLETTER_SIGNUP_BLOCKS)
export type NewsletterSignupBlock = z.infer<typeof NewsletterSignupBlockSchema>

/**
 * What the intake noticed about a signup, for a person reading the list:
 * a throwaway address, a form filled faster than a person types, or an
 * address that keeps coming back. None refuses a signup by itself.
 */
export const NEWSLETTER_SIGNUP_FLAGS = ['disposable', 'fast', 'repeated'] as const
export const NewsletterSignupFlagSchema = z.enum(NEWSLETTER_SIGNUP_FLAGS)
export type NewsletterSignupFlag = z.infer<typeof NewsletterSignupFlagSchema>

export const NewsletterSignupSchema = z.object({
  addedAt: z.string().datetime().nullable(),
  blockedCode: NewsletterSignupBlockSchema.nullable(),
  /** When the last confirmation email went; null while none has. */
  confirmationSentAt: z.string().datetime().nullable(),
  confirmedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  email: z.string(),
  flags: z.array(NewsletterSignupFlagSchema),
  formId: z.string().uuid(),
  id: z.string().uuid(),
  /** The sender's IP address; null when the form did not record it, or once its days are over. */
  ipAddress: z.string().nullable(),
  /** Approximate, from the sender's address; null when the form did not record it. */
  location: PublicFormLocationSchema.nullable(),
  /**
   * What they typed into the name fields, joined; empty when the form asks for
   * none. The record is the person once added.
   */
  name: z.string(),
  /** Where the form was on: the page's origin, for a team with several sites. Null when unknown. */
  pageOrigin: z.string().nullable(),
  /** The CRM record they are, once added. */
  record: NewsletterRecordRefSchema.nullable(),
  source: NewsletterSignupSourceSchema,
  state: NewsletterSignupStateSchema,
  /** What they typed, by field tag, until the record is written; null from then on. */
  values: z.record(NewsletterSignupTagSchema, z.string()).nullable(),
}).strict()
export type NewsletterSignup = z.infer<typeof NewsletterSignupSchema>

/** The Signups strip: everyone, or one state. `blocked` and `expired` show under their own words. */
export const NEWSLETTER_SIGNUP_FILTERS = ['all', 'pending', 'confirmed', 'added', 'blocked'] as const
export const NewsletterSignupFilterSchema = z.enum(NEWSLETTER_SIGNUP_FILTERS)
export type NewsletterSignupFilter = z.infer<typeof NewsletterSignupFilterSchema>

export const NewsletterSignupQuerySchema = z.object({
  cursor: z.string().optional(),
  filter: NewsletterSignupFilterSchema.default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(NEWSLETTER_SIGNUP_LIMITS.signupsPage),
  q: z.string().trim().max(200).optional(),
}).strict()
export type NewsletterSignupQuery = z.infer<typeof NewsletterSignupQuerySchema>

export const NewsletterSignupPageSchema = z.object({
  meta: PaginationMetaSchema,
  rows: z.array(NewsletterSignupSchema),
}).strict()
export type NewsletterSignupPage = z.infer<typeof NewsletterSignupPageSchema>

/**
 * The form as the world sees it: what the embed snippet, the hosted page and
 * the confirmation pages are drawn from. Nothing of the team's CRM is in it.
 */
export const NewsletterSignupFormPublicSchema = z.object({
  /** False while the form takes no signups; the pages say so instead of drawing fields. */
  accepting: z.boolean(),
  buttonLabel: z.string(),
  /** The managed challenge to draw above the button, under the team's own site key; null for none. */
  challenge: z.object({ provider: NewsletterChallengeProviderSchema, siteKey: z.string() }).strict().nullable(),
  description: z.string(),
  fields: z.array(NewsletterSignupFieldSchema.omit({ propertyKey: true })),
  id: z.string().uuid(),
  language: UiLanguageSchema,
  style: NewsletterSignupFormStyleSchema,
  successMessage: z.string(),
  brandName: z.string(),
  title: z.string(),
}).strict()
export type NewsletterSignupFormPublic = z.infer<typeof NewsletterSignupFormPublicSchema>

/**
 * What a submit answers, in the form's language — the shape Mailchimp's
 * `post-json` answers, so a site that handled that handles this.
 * `field` names the input at fault where one is.
 */
export const NewsletterSubscribeResultSchema = z.object({
  field: NewsletterSignupTagSchema.nullable(),
  msg: z.string(),
  result: z.enum(['success', 'error']),
}).strict()
export type NewsletterSubscribeResult = z.infer<typeof NewsletterSubscribeResultSchema>

/** What the hosted page and the embed script post: the fields by tag, and the honeypot, which must be empty. */
export const NewsletterSubscribeInputSchema = z.record(
  z.string().max(64),
  z.string().max(NEWSLETTER_SIGNUP_LIMITS.fieldValueCharacters * 2),
)

/** The honeypot input's name for a form: a field no person sees, which bots fill. */
export const newsletterSignupHoneypotName = (formId: string): string => `b_${formId.replaceAll('-', '')}`

/**
 * The addresses a form, its snippet and its emails name, relative to the
 * API's public origin (`post`, `postJson`, `confirm`, `form`, `script`) or the
 * admin's (`page`, `sentPage`, `confirmedPage`, `invalidPage`).
 */
export const NEWSLETTER_SIGNUP_PUBLIC_PATHS = {
  /** A proof-of-work challenge the script solves before posting; answered with CORS for any site. */
  challenge: (formId: string) => `/api/newsletter/forms/${formId}/challenge`,
  /** The confirmation email's link: `token` is the signup's signed token; lands on `confirmedPage` or the redirect. */
  confirm: (token: string) => `/api/newsletter/subscribe/confirm/${token}`,
  /** The hosted page after the link is pressed. */
  confirmedPage: (formId: string) => `/newsletter/subscribe/${formId}/confirmed`,
  /** The form as the world sees it (`NewsletterSignupFormPublicSchema`). */
  form: (formId: string) => `/api/newsletter/forms/${formId}/public`,
  /** The hosted page for a link whose signup is gone or expired. */
  invalidPage: (formId: string) => `/newsletter/subscribe/${formId}/invalid`,
  /** The hosted form: the link to share from an app, a message or a code. */
  page: (formId: string) => `/newsletter/subscribe/${formId}`,
  /** A plain form post, answered with a redirect to the hosted pages. */
  post: (formId: string) => `/api/newsletter/subscribe/post?f=${formId}`,
  /** A script's post, answered as `NewsletterSubscribeResultSchema`; `&c=<callback>` on a GET answers JSONP. */
  postJson: (formId: string) => `/api/newsletter/subscribe/post-json?f=${formId}`,
  /** The embed script every snippet loads. */
  script: '/api/newsletter/embed.js',
  /** The hosted page after a plain post: "almost finished, check your inbox". */
  sentPage: (formId: string) => `/newsletter/subscribe/${formId}/sent`,
} as const

/**
 * The worker job that sends one signup's confirmation email. `count` is the
 * row's `confirmationCount` when the job was made: a job behind the row's
 * count is a resend's older twin and sends nothing.
 */
export const NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC = 'newsletter.signup-confirmation'
export const NewsletterSignupConfirmationJobSchema = z.object({
  count: z.number().int().positive(),
  signupId: z.string().uuid(),
}).strict()
export type NewsletterSignupConfirmationJob = z.infer<typeof NewsletterSignupConfirmationJobSchema>

/** One member's selected-team alerts for newly confirmed and added subscribers. */
export const NewsletterSubscriberAlertPreferenceUpdateSchema = z.object({
  agentId: z.string().uuid().nullable(),
  channel: z.enum(['off', 'notification', 'email']),
  cadence: z.enum(['immediate', 'daily', 'weekly']),
  timezone: z.string().min(1).max(100).refine((value) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
  }, 'Use an IANA time zone'),
}).strict()
export type NewsletterSubscriberAlertPreferenceUpdate = z.infer<typeof NewsletterSubscriberAlertPreferenceUpdateSchema>
export const NewsletterSubscriberAlertPreferenceSchema = NewsletterSubscriberAlertPreferenceUpdateSchema.extend({
  agentUnavailable: z.boolean(),
  emailUnavailable: z.boolean(),
}).strict()
export type NewsletterSubscriberAlertPreference = z.infer<typeof NewsletterSubscriberAlertPreferenceSchema>

export const NewsletterSubscriberAlertAgentsResponseSchema = z.object({
  agents: z.array(z.object({
    id: z.string().uuid(), name: z.string().min(1), visibility: z.enum(['private', 'team']),
  }).strict()),
}).strict()

/**
 * The worker job that writes a person's marketing consent into the team's
 * CRM on the person's own act (a signup, its confirmation, an unsubscribe, a
 * resubscribe), and for a signup also the record and the list membership.
 * `at` is the moment of the act, so a late job never overwrites a later one.
 */
export const NEWSLETTER_CONSENT_WRITE_TOPIC = 'newsletter.consent-write'
export const NewsletterConsentWriteJobSchema = z.object({
  at: z.string().datetime(),
  /** Lowercased. */
  email: z.string().min(3).max(320),
  /** The form the signup came through, for the record's source and the list. */
  formId: z.string().uuid().optional(),
  /** The signup row to settle: its record reference, then its list membership and state. */
  signupId: z.string().uuid().optional(),
  source: NewsletterConsentSourceSchema,
  state: NewsletterConsentStateSchema,
  /**
   * The contact form submission whose marketing box was confirmed
   * (docs/standards/contact-forms.md): its record is made from what it holds
   * when nobody has the address yet, and joins its form's list.
   */
  submissionId: z.string().uuid().optional(),
  teamId: z.string().uuid(),
}).strict()
export type NewsletterConsentWriteJob = z.infer<typeof NewsletterConsentWriteJobSchema>
