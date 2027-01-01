import { z } from 'zod'

import { UiLanguageSchema } from './identity.js'
import { NewsletterRecordRefSchema, NewsletterSenderSchema } from './newsletter.js'
import {
  NewsletterSignupFlagSchema,
  NewsletterSignupFormStyleSchema,
  NewsletterSignupInstallationSchema,
  NewsletterSignupRedirectSchema,
  NewsletterSignupTagSchema,
} from './newsletter-signup.js'
import { PublicFormLocationSchema } from './public-form-location.js'

/**
 * Contact forms (docs/plans/2026-10-16-contact-forms.md): a form a team puts
 * on its website so people can write to it. Each form has its own fields,
 * its own contact list, and its own snippet, hosted link and brief, as a
 * signup form has. Every submission is kept under the form, writes or
 * updates the person's CRM record and joins the form's list. A team mailbox
 * is told about each one.
 *
 * Writing in is not agreeing to marketing. The form's list requires consent,
 * so a campaign to it reaches only people who confirmed marketing. A form's
 * marketing tick box starts the same double opt-in a signup form does: one
 * confirmation email, and consent becomes `confirmed` with source
 * `contact_form` only when its link is pressed. An unticked box records
 * nothing, and never `declined`.
 */

export const CONTACT_FORM_LIMITS = {
  buttonCharacters: 40,
  /** A marketing confirmation not pressed within this many days lapses; the submission stays. */
  confirmationDays: 30,
  descriptionCharacters: 500,
  fieldHelpCharacters: 200,
  fieldLabelCharacters: 200,
  fieldOptionCharacters: 200,
  fieldOptions: 50,
  fieldsPerForm: 20,
  /** What a person may type into a single-line field. */
  fieldValueCharacters: 500,
  formNameCharacters: 120,
  formsPerTeam: 50,
  /** What a person may write in a `textarea`. */
  messageCharacters: 5000,
  redirectUrlCharacters: 2000,
  /** Submissions are kept this long, then deleted with their values. */
  submissionKeptDays: 365,
  submissionsPage: 50,
  successCharacters: 300,
  titleCharacters: 120,
} as const

/**
 * What a field asks for. `email` is the one field every form has. `select`
 * (a dropdown) and `radio` take one of their options; `checkboxes` takes any
 * of them; `checkbox` is one tick box that is ticked or not. `consent` is the
 * marketing tick box: at most one per form, never required, and ticking it
 * sends the confirmation email.
 */
export const CONTACT_FORM_FIELD_KINDS = [
  'email', 'text', 'textarea', 'phone', 'select', 'radio', 'checkbox', 'checkboxes', 'consent',
] as const
export const ContactFormFieldKindSchema = z.enum(CONTACT_FORM_FIELD_KINDS)
export type ContactFormFieldKind = z.infer<typeof ContactFormFieldKindSchema>

/** The kinds that offer options; every other kind has none. */
export const CONTACT_FORM_CHOICE_KINDS: readonly ContactFormFieldKind[] = ['select', 'radio', 'checkboxes']

/** The tag the email field always has, and the one the marketing tick box has. */
export const CONTACT_FORM_EMAIL_TAG = 'EMAIL'
export const CONTACT_FORM_CONSENT_TAG = 'MARKETING'

export const ContactFormFieldOptionSchema = z.object({
  label: z.string().trim().min(1).max(CONTACT_FORM_LIMITS.fieldOptionCharacters),
  /** What is posted and kept; the label is what people read. */
  value: z.string().trim().min(1).max(CONTACT_FORM_LIMITS.fieldOptionCharacters),
}).strict()
export type ContactFormFieldOption = z.infer<typeof ContactFormFieldOptionSchema>

export const ContactFormFieldSchema = z.object({
  help: z.string().trim().max(CONTACT_FORM_LIMITS.fieldHelpCharacters),
  kind: ContactFormFieldKindSchema,
  /** For `consent`, the sentence beside the box, such as "I'd like news and offers by email". */
  label: z.string().trim().min(1).max(CONTACT_FORM_LIMITS.fieldLabelCharacters),
  options: z.array(ContactFormFieldOptionSchema).max(CONTACT_FORM_LIMITS.fieldOptions),
  /**
   * The CRM property the value is written to, or null to keep it on the
   * submission only. A message, a choice of topic or a tick box is usually
   * kept on the submission. `email` always writes the record's email, and
   * `consent` never names a property: consent has its own path.
   */
  propertyKey: z.string().min(1).max(200).nullable(),
  required: z.boolean(),
  tag: NewsletterSignupTagSchema,
}).strict()
export type ContactFormField = z.infer<typeof ContactFormFieldSchema>

const fieldsRule = (fields: readonly ContactFormField[]): boolean => {
  const emails = fields.filter((field) => field.kind === 'email')
  const consents = fields.filter((field) => field.kind === 'consent')
  return emails.length === 1 && emails[0]?.tag === CONTACT_FORM_EMAIL_TAG && emails[0].required
    && consents.length <= 1
    && consents.every((field) =>
      field.tag === CONTACT_FORM_CONSENT_TAG && !field.required && field.propertyKey === null)
    && new Set(fields.map((field) => field.tag)).size === fields.length
    && fields.every((field) => (CONTACT_FORM_CHOICE_KINDS.includes(field.kind)
      ? field.options.length > 0 && new Set(field.options.map((option) => option.value)).size === field.options.length
      : field.options.length === 0))
}

/**
 * The fields in the order the form shows them: exactly one required EMAIL,
 * at most one MARKETING tick box that is never required, no tag twice, and
 * options only on the choice kinds, each value once.
 */
export const ContactFormFieldsSchema = z.array(ContactFormFieldSchema)
  .min(1).max(CONTACT_FORM_LIMITS.fieldsPerForm)
  .refine(fieldsRule,
    'A form has one required EMAIL field, at most one optional MARKETING tick box, and no tag twice.')

/** Why a form is not taking submissions right now. */
export const ContactFormBlockSchema = z.enum(['noList'])
export type ContactFormBlock = z.infer<typeof ContactFormBlockSchema>

export const ContactFormCountsSchema = z.object({
  /** Every submission kept. */
  total: z.number().int().nonnegative(),
  /** Not opened by anyone in the team yet. */
  unread: z.number().int().nonnegative(),
}).strict()
export type ContactFormCounts = z.infer<typeof ContactFormCountsSchema>

export const ContactFormSchema = z.object({
  /** Null while the form takes submissions. */
  blocked: ContactFormBlockSchema.nullable(),
  buttonLabel: z.string(),
  /** Whether the team's managed challenge (Turnstile or hCaptcha, its own keys) stands before the button. */
  challenge: z.boolean(),
  /**
   * Whether the installed form is listed under Clients › Channels. On by
   * default: people who write in expect an answer.
   */
  channel: z.boolean(),
  counts: ContactFormCountsSchema,
  createdAt: z.string().datetime(),
  description: z.string(),
  fields: ContactFormFieldsSchema,
  id: z.string().uuid(),
  /** Where the snippet has run, as a signup form's is recorded; null until it has run on some website. */
  installation: NewsletterSignupInstallationSchema.nullable(),
  language: UiLanguageSchema,
  /** The consent-required list people join; null when it was deleted since. */
  listId: z.string().uuid().nullable(),
  name: z.string(),
  /**
   * The team mailbox told of each submission, with a reply going to the
   * person who wrote. It also sends the marketing confirmation email. Null
   * when none is chosen or the chosen one is gone: submissions are still
   * kept, and nobody is emailed.
   */
  notify: NewsletterSenderSchema.nullable(),
  /** Whether each submission keeps the sender's IP address itself, for `PUBLIC_FORM_IP_ADDRESS_KEPT_DAYS`. Off by default. */
  recordIpAddress: z.boolean(),
  /** Whether each submission records roughly where it came from, from the sender's address. Off by default. */
  recordLocation: z.boolean(),
  /** Where a submit lands: a page on the team's own site, or Nessie's own thank-you page when null. */
  redirectUrl: z.string().nullable(),
  style: NewsletterSignupFormStyleSchema,
  /** What the embedded form says after a submit, in place of the fields. Empty means the fixed words. */
  successMessage: z.string(),
  title: z.string(),
  updatedAt: z.string().datetime(),
}).strict()
export type ContactForm = z.infer<typeof ContactFormSchema>

export const ContactFormsResponseSchema = z.object({
  forms: z.array(ContactFormSchema).max(CONTACT_FORM_LIMITS.formsPerTeam),
}).strict()

const FormNameSchema = z.string().trim().min(1).max(CONTACT_FORM_LIMITS.formNameCharacters)

/**
 * A new form fills a consent-required list of its own, named after it, unless
 * the team picks another contact form's list (`listId`). The server fills the
 * title, the button and the default fields from the language: email, first
 * name, last name, phone, a message and the marketing tick box.
 */
export const ContactFormCreateSchema = z.object({
  language: UiLanguageSchema,
  listId: z.string().uuid().nullable(),
  name: FormNameSchema,
}).strict()
export type ContactFormCreate = z.infer<typeof ContactFormCreateSchema>

export const ContactFormUpdateSchema = z.object({
  buttonLabel: z.string().trim().min(1).max(CONTACT_FORM_LIMITS.buttonCharacters),
  challenge: z.boolean(),
  channel: z.boolean(),
  description: z.string().trim().max(CONTACT_FORM_LIMITS.descriptionCharacters),
  fields: ContactFormFieldsSchema,
  language: UiLanguageSchema,
  /** Only a consent-required list; any other is refused with `CONTACT_FORM_LIST_NOT_CONSENTED`. */
  listId: z.string().uuid(),
  name: FormNameSchema,
  notifyConnectionId: z.string().uuid().nullable(),
  recordIpAddress: z.boolean(),
  recordLocation: z.boolean(),
  redirectUrl: NewsletterSignupRedirectSchema.nullable(),
  style: NewsletterSignupFormStyleSchema,
  successMessage: z.string().trim().max(CONTACT_FORM_LIMITS.successCharacters),
  title: z.string().trim().min(1).max(CONTACT_FORM_LIMITS.titleCharacters),
}).strict().partial().refine((patch) => Object.keys(patch).length > 0, 'Nothing to change.')
export type ContactFormUpdate = z.infer<typeof ContactFormUpdateSchema>

/** One field's answer: text for most kinds, the ticked values for `checkboxes`, `yes` or empty for a tick box. */
export const ContactFormValueSchema = z.union([z.string(), z.array(z.string())])
export type ContactFormValue = z.infer<typeof ContactFormValueSchema>

/**
 * What became of the marketing tick box: `none` when it was not ticked or the
 * form has none, `pending` while the confirmation email waits, `confirmed`
 * once its link was pressed, `lapsed` when it never was.
 */
export const CONTACT_FORM_MARKETING_STATES = ['none', 'pending', 'confirmed', 'lapsed'] as const
export const ContactFormMarketingSchema = z.enum(CONTACT_FORM_MARKETING_STATES)
export type ContactFormMarketing = z.infer<typeof ContactFormMarketingSchema>

/** Where a submission came from: the embedded snippet, Nessie's hosted page, or a site posting itself. */
export const ContactFormSourceSchema = z.enum(['embed', 'page', 'api'])

export const ContactFormSubmissionSchema = z.object({
  createdAt: z.string().datetime(),
  email: z.string(),
  flags: z.array(NewsletterSignupFlagSchema),
  formId: z.string().uuid(),
  id: z.string().uuid(),
  /** The sender's IP address; null when the form did not record it, or once its days are over. */
  ipAddress: z.string().nullable(),
  /** Approximate, from the sender's address; null when the form did not record it. */
  location: PublicFormLocationSchema.nullable(),
  marketing: ContactFormMarketingSchema,
  /** The name the form asked for, given and family joined; empty when it asked none. */
  name: z.string(),
  pageOrigin: z.string().nullable(),
  /** When somebody in the team first opened it; null while unread. */
  readAt: z.string().datetime().nullable(),
  /** The CRM record it wrote or matched, as a signup names one; null while the write is pending or refused. */
  record: NewsletterRecordRefSchema.nullable(),
  source: ContactFormSourceSchema,
  /** Every field's answer by tag, the email included. */
  values: z.record(NewsletterSignupTagSchema, ContactFormValueSchema),
}).strict()
export type ContactFormSubmission = z.infer<typeof ContactFormSubmissionSchema>

export const CONTACT_FORM_SUBMISSION_FILTERS = ['all', 'unread', 'marketing'] as const
export const ContactFormSubmissionFilterSchema = z.enum(CONTACT_FORM_SUBMISSION_FILTERS)
export type ContactFormSubmissionFilter = z.infer<typeof ContactFormSubmissionFilterSchema>

export const ContactFormSubmissionQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  filter: ContactFormSubmissionFilterSchema.default('all'),
  limit: z.coerce.number().int().min(1).max(CONTACT_FORM_LIMITS.submissionsPage)
    .default(CONTACT_FORM_LIMITS.submissionsPage),
  q: z.string().trim().max(200).optional(),
}).strict()
export type ContactFormSubmissionQuery = z.infer<typeof ContactFormSubmissionQuerySchema>

export const ContactFormSubmissionPageSchema = z.object({
  meta: z.object({
    counts: z.record(ContactFormSubmissionFilterSchema, z.number().int().nonnegative()),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative(),
  }).strict(),
  submissions: z.array(ContactFormSubmissionSchema).max(CONTACT_FORM_LIMITS.submissionsPage),
}).strict()
export type ContactFormSubmissionPage = z.infer<typeof ContactFormSubmissionPageSchema>

/** A submission opened by a person marks it read; there is no way back to unread. */
export const ContactFormSubmissionReadSchema = z.object({ read: z.literal(true) }).strict()

/** The form as the world sees it: what the hosted page, the snippet and the brief are drawn from. */
export const ContactFormPublicSchema = z.object({
  accepting: z.boolean(),
  buttonLabel: z.string(),
  challenge: z.object({ provider: z.enum(['turnstile', 'hcaptcha']), siteKey: z.string() }).strict().nullable(),
  description: z.string(),
  fields: z.array(ContactFormFieldSchema.omit({ propertyKey: true })),
  id: z.string().uuid(),
  language: UiLanguageSchema,
  style: NewsletterSignupFormStyleSchema,
  successMessage: z.string(),
  brandName: z.string(),
  title: z.string(),
}).strict()
export type ContactFormPublic = z.infer<typeof ContactFormPublicSchema>

/**
 * The addresses a contact form names. The public ones answer any site
 * without credentials, as a signup form's do, and share its protection: the
 * proof of work, the honeypot, the fill time and the rate limits.
 */
export const CONTACT_FORM_PUBLIC_PATHS = {
  challenge: (formId: string) => `/api/contact/forms/${formId}/challenge`,
  /** The marketing confirmation email's link. */
  confirm: (token: string) => `/api/contact/confirm/${token}`,
  confirmedPage: (formId: string) => `/contact/${formId}/confirmed`,
  form: (formId: string) => `/api/contact/forms/${formId}/public`,
  invalidPage: (formId: string) => `/contact/${formId}/invalid`,
  page: (formId: string) => `/contact/${formId}`,
  post: (formId: string) => `/api/contact/post?f=${formId}`,
  postJson: (formId: string) => `/api/contact/post-json?f=${formId}`,
  sentPage: (formId: string) => `/contact/${formId}/sent`,
} as const

/** The signed-in routes, under the team. */
export const CONTACT_FORM_ROUTES = {
  form: (formId: string) => `/api/v1/comms/contact-forms/${formId}`,
  forms: '/api/v1/comms/contact-forms',
  submission: (formId: string, submissionId: string) =>
    `/api/v1/comms/contact-forms/${formId}/submissions/${submissionId}`,
  submissions: (formId: string) => `/api/v1/comms/contact-forms/${formId}/submissions`,
} as const

/** The honeypot a contact form carries, named as a signup form's is, so one embed script reads both. */
export const contactFormHoneypotName = (formId: string): string => `b_${formId.replaceAll('-', '')}`

export const CONTACT_FORM_ERROR_CODES = [
  'CONTACT_FORM_FIELD_INVALID',
  'CONTACT_FORM_LIMIT',
  'CONTACT_FORM_LIST_NOT_CONSENTED',
  'CONTACT_FORM_NOT_ACCEPTING',
  'CONTACT_FORM_NOT_FOUND',
  'CONTACT_FORM_SUBMISSION_NOT_FOUND',
  'CONTACT_FORM_TOO_MANY',
] as const
export type ContactFormErrorCode = (typeof CONTACT_FORM_ERROR_CODES)[number]

/** The worker job told of each submission: write the CRM record, add it to the list, email the team. */
export const CONTACT_FORM_SUBMITTED_TOPIC = 'contact.form-submitted'
export const ContactFormSubmittedJobSchema = z.object({
  submissionId: z.string().uuid(),
  teamId: z.string().uuid(),
}).strict()

/** The worker job that sends the marketing confirmation email for a ticked box. */
export const CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC = 'contact.marketing-confirmation'
export const ContactFormMarketingConfirmationJobSchema = ContactFormSubmittedJobSchema
