import { z } from 'zod'

import { PaginationMetaSchema } from './api.js'
import { UiLanguageSchema } from './identity.js'
import { NewsletterEmailDocumentSchema } from './newsletter-email.js'

/**
 * Clients › Newsletter: the contract between the admin, the API, the worker
 * and the agent tools (docs/standards/newsletter.md).
 *
 * A campaign is one email sent once to one contact list. The people are the
 * CRM's: a recipient names a CRM record by reference and carries only what
 * the send itself made true — the address it went to, and what came back.
 */

export const NEWSLETTER_CAMPAIGN_STATUSES = ['draft', 'scheduled', 'sending', 'sent'] as const
export const NewsletterCampaignStatusSchema = z.enum(NEWSLETTER_CAMPAIGN_STATUSES)
export type NewsletterCampaignStatus = z.infer<typeof NewsletterCampaignStatusSchema>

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

/** Why the list's people who are not getting a campaign are not. */
export const NewsletterSkippedSchema = z.object({
  /** Their mail bounced for good before. */
  bounced: z.number().int().nonnegative(),
  /** The CRM says they declined marketing (`NewsletterConsentSchema`); absent in progress stored before the field. */
  declined: z.number().int().nonnegative().default(0),
  /** A second record with an address already on this send. */
  duplicate: z.number().int().nonnegative(),
  noEmail: z.number().int().nonnegative(),
  /** On a consent-required list (a contact form's), marketing is not confirmed yet; absent before the field. */
  notConfirmed: z.number().int().nonnegative().default(0),
  /** The CRM would not show the record to the person sending. */
  unreadable: z.number().int().nonnegative(),
  unsubscribed: z.number().int().nonnegative(),
}).strict()
export type NewsletterSkipped = z.infer<typeof NewsletterSkippedSchema>

export const emptyNewsletterSkipped = (): NewsletterSkipped =>
  ({ bounced: 0, declined: 0, duplicate: 0, noEmail: 0, notConfirmed: 0, unreadable: 0, unsubscribed: 0 })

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

/** The unique outcomes of a send; rates are of `delivered`. */
export const NewsletterCampaignCountsSchema = z.object({
  bounced: z.number().int().nonnegative(),
  clicked: z.number().int().nonnegative(),
  /** The mail server would not take these. */
  failed: z.number().int().nonnegative(),
  opened: z.number().int().nonnegative(),
  /** People the campaign is going to. */
  recipients: z.number().int().nonnegative(),
  /** Handed to the mail server so far. */
  sent: z.number().int().nonnegative(),
  unsubscribedAll: z.number().int().nonnegative(),
  unsubscribedList: z.number().int().nonnegative(),
}).strict()
export type NewsletterCampaignCounts = z.infer<typeof NewsletterCampaignCountsSchema>

/** Why sending stopped for now; the worker resumes by itself at `until`. */
export const NewsletterPauseReasonSchema = z.enum(['providerLimit', 'senderUnavailable'])
export type NewsletterPauseReason = z.infer<typeof NewsletterPauseReasonSchema>

/** A team mailbox a newsletter can be sent through; its address is the From. */
export const NewsletterSenderSchema = z.object({
  address: z.string(),
  connectionId: z.string().uuid(),
  label: z.string(),
}).strict()
export type NewsletterSender = z.infer<typeof NewsletterSenderSchema>

/** An agent a person may put in charge of what a campaign's recipients do. */
export const NewsletterAgentSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  visibility: z.enum(['private', 'team']),
}).strict()
export type NewsletterAgent = z.infer<typeof NewsletterAgentSchema>

export const NewsletterCampaignSummarySchema = z.object({
  /** Set on this campaign alone; null inherits the list's agent, then the team's. */
  agentId: z.string().uuid().nullable(),
  completedAt: z.string().datetime().nullable(),
  contentRevision: z.number().int().nonnegative(),
  /** Null until it is sent or scheduled. */
  counts: NewsletterCampaignCountsSchema.nullable(),
  createdAt: z.string().datetime(),
  fromName: z.string(),
  /** Whether the email has any block: what "the email is written" means to the setup page. */
  hasContent: z.boolean(),
  id: z.string().uuid(),
  listId: z.string().uuid().nullable(),
  /** The team's name for it; recipients see the subject. */
  name: z.string(),
  paused: z.object({ reason: NewsletterPauseReasonSchema, until: z.string().datetime() }).strict().nullable(),
  previewText: z.string(),
  /** The campaign this one re-sends, and to whom. */
  resend: z.object({ newPeople: z.boolean(), of: z.string().uuid(), unopened: z.boolean() }).strict().nullable(),
  scheduledFor: z.string().datetime().nullable(),
  /** Null when no mailbox is chosen, or the chosen one is gone. */
  sender: NewsletterSenderSchema.nullable(),
  sentAt: z.string().datetime().nullable(),
  status: NewsletterCampaignStatusSchema,
  subject: z.string(),
  updatedAt: z.string().datetime(),
}).strict()
export type NewsletterCampaignSummary = z.infer<typeof NewsletterCampaignSummarySchema>

/** What every recipient's copy of a campaign shares, fixed when the send was admitted. */
export const NewsletterSendContextSchema = z.object({
  language: UiLanguageSchema,
  /** The click table: a tracked link names its place here. */
  links: z.array(z.object({ label: z.string(), url: z.string() }).strict()),
  logoUrl: z.string().nullable(),
  /** Public addresses of the pictures the email shows, by Documents page id. */
  pictures: z.record(z.string(), z.string()),
  postalAddress: z.string(),
  teamName: z.string(),
}).strict()
export type NewsletterSendContext = z.infer<typeof NewsletterSendContextSchema>

export const NewsletterCampaignSchema = NewsletterCampaignSummarySchema.extend({
  content: NewsletterEmailDocumentSchema,
  /** What went out with it, so a sent campaign previews as it was sent; null until it is sent or scheduled. */
  sendContext: NewsletterSendContextSchema.nullable(),
}).strict()
export type NewsletterCampaign = z.infer<typeof NewsletterCampaignSchema>

const NameSchema = z.string().trim().min(1).max(NEWSLETTER_LIMITS.nameCharacters)

/** Where a new campaign's email starts from. A preset of Nessie's is sent as `content`. */
export const NewsletterCampaignStartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('blank') }).strict(),
  z.object({ content: NewsletterEmailDocumentSchema, kind: z.literal('content') }).strict(),
  z.object({ kind: z.literal('template'), templateId: z.string().uuid() }).strict(),
  z.object({ campaignId: z.string().uuid(), kind: z.literal('campaign') }).strict(),
])
export type NewsletterCampaignStart = z.infer<typeof NewsletterCampaignStartSchema>

export const NewsletterCampaignCreateSchema = z.object({
  listId: z.string().uuid().nullable(),
  name: NameSchema,
  start: NewsletterCampaignStartSchema,
}).strict()
export type NewsletterCampaignCreate = z.infer<typeof NewsletterCampaignCreateSchema>

/** A draft's own fields; `agentId` and `name` may change at any time, the rest only while it is a draft. */
export const NewsletterCampaignUpdateSchema = z.object({
  agentId: z.string().uuid().nullable(),
  fromName: z.string().trim().max(NEWSLETTER_LIMITS.fromNameCharacters),
  listId: z.string().uuid().nullable(),
  name: NameSchema,
  previewText: z.string().trim().max(NEWSLETTER_LIMITS.previewTextCharacters),
  senderConnectionId: z.string().uuid().nullable(),
  subject: z.string().trim().max(NEWSLETTER_LIMITS.subjectCharacters),
}).strict().partial().refine((patch) => Object.keys(patch).length > 0, 'Nothing to change.')
export type NewsletterCampaignUpdate = z.infer<typeof NewsletterCampaignUpdateSchema>

/** The whole email, written over the revision the writer last read. */
export const NewsletterContentWriteSchema = z.object({
  baseRevision: z.number().int().nonnegative(),
  content: NewsletterEmailDocumentSchema,
}).strict()
export type NewsletterContentWrite = z.infer<typeof NewsletterContentWriteSchema>

export const NewsletterDuplicateSchema = z.object({ name: NameSchema }).strict()

/**
 * How far the audience has been worked out. The people are read from the CRM
 * as the person sending, a slice a request, so the caller asks again until
 * `state` is `ready`.
 */
export const NewsletterAudienceSchema = z.object({
  /** List members looked at so far, of `total`. */
  looked: z.number().int().nonnegative(),
  /** People who will get the email. */
  recipients: z.number().int().nonnegative(),
  skipped: NewsletterSkippedSchema,
  state: z.enum(['resolving', 'ready']),
  total: z.number().int().nonnegative(),
}).strict()
export type NewsletterAudience = z.infer<typeof NewsletterAudienceSchema>

export const NewsletterAudienceRequestSchema = z.object({
  /** Start over: the list or its people changed since the last look. */
  restart: z.boolean().optional(),
}).strict()

/** The language the footer is written in: the sender's own. */
export const NewsletterSendSchema = z.object({ language: UiLanguageSchema }).strict()
export type NewsletterSend = z.infer<typeof NewsletterSendSchema>

export const NewsletterScheduleSchema = z.object({
  at: z.string().datetime(),
  language: UiLanguageSchema,
}).strict()
export type NewsletterSchedule = z.infer<typeof NewsletterScheduleSchema>

export const NewsletterTestSchema = z.object({ language: UiLanguageSchema }).strict()
export const NewsletterTestResultSchema = z.object({ sentTo: z.string() }).strict()
export type NewsletterTestResult = z.infer<typeof NewsletterTestResultSchema>

/** A new campaign to the people a sent one missed; it is a draft until its audience is ready and it is sent. */
export const NewsletterResendSchema = z.object({
  /** People who joined the list after the send. */
  newPeople: z.boolean(),
  subject: z.string().trim().min(1).max(NEWSLETTER_LIMITS.subjectCharacters),
  /** People it was delivered to who did not open it. */
  unopened: z.boolean(),
}).strict().refine((choice) => choice.newPeople || choice.unopened, 'Choose who to send it to.')
export type NewsletterResend = z.infer<typeof NewsletterResendSchema>

/** How many people each resend choice would reach, counted without reading the CRM. */
export const NewsletterResendAudienceSchema = z.object({
  newPeople: z.number().int().nonnegative(),
  unopened: z.number().int().nonnegative(),
}).strict()
export type NewsletterResendAudience = z.infer<typeof NewsletterResendAudienceSchema>

/** What the lists do not carry: totals, the first day, the links and why people left. */
export const NewsletterCampaignReportSchema = z.object({
  clicksTotal: z.number().int().nonnegative(),
  /** Opens and clicks per hour for the 24 hours after the send began. */
  firstDay: z.array(z.object({
    clicks: z.number().int().nonnegative(),
    hour: z.number().int().min(0).max(23),
    opens: z.number().int().nonnegative(),
  }).strict()).length(24),
  /**
   * The conversation the follow-up agent was last told about this campaign
   * in, while the reader may open it; null before its first wake.
   */
  followUpConversation: z.object({ channelId: z.string().uuid(), threadId: z.string().uuid() }).strict().nullable(),
  links: z.array(z.object({
    clickedUnique: z.number().int().nonnegative(),
    clicksTotal: z.number().int().nonnegative(),
    label: z.string(),
    url: z.string(),
  }).strict()),
  opensTotal: z.number().int().nonnegative(),
  resendAudience: NewsletterResendAudienceSchema,
  skipped: NewsletterSkippedSchema,
  unsubscribeReasons: z.record(z.union([NewsletterUnsubscribeReasonSchema, z.literal('unspecified')]),
    z.number().int().nonnegative()),
}).strict()
export type NewsletterCampaignReport = z.infer<typeof NewsletterCampaignReportSchema>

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

/** A design the team saved to start campaigns from. Nessie's presets live in the admin. */
export const NewsletterTemplateSchema = z.object({
  content: NewsletterEmailDocumentSchema,
  createdAt: z.string().datetime(),
  id: z.string().uuid(),
  name: z.string(),
}).strict()
export type NewsletterTemplate = z.infer<typeof NewsletterTemplateSchema>

export const NewsletterTemplateCreateSchema = z.object({
  content: NewsletterEmailDocumentSchema,
  name: z.string().trim().min(1).max(NEWSLETTER_LIMITS.templateNameCharacters),
}).strict()
export type NewsletterTemplateCreate = z.infer<typeof NewsletterTemplateCreateSchema>

/** The Documents folder the team keeps newsletter pictures in. */
export const NewsletterPicturesFolderSchema = z.object({
  name: z.string(),
  pageId: z.string().uuid(),
  /** The folder's place, for a person: the space, then the folders above it. */
  path: z.string(),
  spaceId: z.string().uuid(),
}).strict()
export type NewsletterPicturesFolder = z.infer<typeof NewsletterPicturesFolderSchema>

/** Who follows up on what recipients do: a campaign's own choice wins, then its list's, then the default. */
export const NewsletterFollowUpSchema = z.object({
  byList: z.record(z.string().uuid(), z.string().uuid()),
  defaultAgentId: z.string().uuid().nullable(),
}).strict()
export type NewsletterFollowUp = z.infer<typeof NewsletterFollowUpSchema>

/** A managed challenge a team may put on its forms under its own keys; the secret is held sealed, never read back. */
export const NewsletterChallengeProviderSchema = z.enum(['turnstile', 'hcaptcha'])
export type NewsletterChallengeProvider = z.infer<typeof NewsletterChallengeProviderSchema>

export const NewsletterChallengeSettingsSchema = z.object({
  provider: NewsletterChallengeProviderSchema,
  /** Whether a secret is held; the secret itself is never answered. */
  secretSet: z.boolean(),
  siteKey: z.string().min(1).max(200),
}).strict()
export type NewsletterChallengeSettings = z.infer<typeof NewsletterChallengeSettingsSchema>

export const NewsletterChallengeSettingsUpdateSchema = z.object({
  provider: NewsletterChallengeProviderSchema,
  /** Written when given; absent keeps the secret already held. */
  secret: z.string().min(1).max(500).optional(),
  siteKey: z.string().trim().min(1).max(200),
}).strict()
export type NewsletterChallengeSettingsUpdate = z.infer<typeof NewsletterChallengeSettingsUpdateSchema>

export const NewsletterSettingsSchema = z.object({
  /** Null until the team enters a provider's keys. */
  challenge: NewsletterChallengeSettingsSchema.nullable(),
  followUp: NewsletterFollowUpSchema,
  /** Null until the team chooses one, or when the chosen folder is gone. */
  picturesFolder: NewsletterPicturesFolderSchema.nullable(),
  /** The address every email's footer carries. */
  postalAddress: z.string(),
}).strict()
export type NewsletterSettings = z.infer<typeof NewsletterSettingsSchema>

export const NewsletterSettingsUpdateSchema = z.object({
  /** Null removes the provider; a form that asked for a challenge then stops asking. */
  challenge: NewsletterChallengeSettingsUpdateSchema.nullable(),
  defaultAgentId: z.string().uuid().nullable(),
  picturesFolder: z.object({ pageId: z.string().uuid(), spaceId: z.string().uuid() }).strict().nullable(),
  postalAddress: z.string().trim().max(NEWSLETTER_LIMITS.postalAddressCharacters),
}).strict().partial().refine((patch) => Object.keys(patch).length > 0, 'Nothing to change.')
export type NewsletterSettingsUpdate = z.infer<typeof NewsletterSettingsUpdateSchema>

export const NewsletterListAgentUpdateSchema = z.object({ agentId: z.string().uuid().nullable() }).strict()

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

/** The codes a refusal carries; the admin maps each to its own sentence. */
export const NEWSLETTER_ERROR_CODES = [
  'NEWSLETTER_AGENT_NOT_ALLOWED',
  'NEWSLETTER_AUDIENCE_NOT_READY',
  'NEWSLETTER_CAMPAIGN_NOT_FOUND',
  /** The managed challenge's token was missing, wrong, spent or for another site. */
  'NEWSLETTER_CHALLENGE_FAILED',
  /** A form asked for a managed challenge while the team has entered no provider. */
  'NEWSLETTER_CHALLENGE_NOT_CONFIGURED',
  'NEWSLETTER_CONTENT_CONFLICT',
  /** Signup forms (newsletter-signup.ts): a field names a property the CRM has not got, or cannot ask for. */
  'NEWSLETTER_FORM_FIELD_INVALID',
  'NEWSLETTER_FORM_LIMIT',
  /** The form has no list or no mailbox, or is gone: the public routes' one refusal. */
  'NEWSLETTER_FORM_NOT_ACCEPTING',
  'NEWSLETTER_FORM_NOT_FOUND',
  'NEWSLETTER_LIST_NOT_FOUND',
  'NEWSLETTER_NOBODY_TO_SEND_TO',
  'NEWSLETTER_NOT_DRAFT',
  'NEWSLETTER_NOT_READY',
  'NEWSLETTER_NOT_SCHEDULED',
  'NEWSLETTER_NOT_SENT',
  'NEWSLETTER_PICTURE_UNAVAILABLE',
  'NEWSLETTER_PICTURES_FOLDER_NOT_FOUND',
  'NEWSLETTER_PICTURE_UNAVAILABLE',
  'NEWSLETTER_SCHEDULE_IN_PAST',
  'NEWSLETTER_SENDER_UNAVAILABLE',
  /** The confirmation link names nobody, or a signup that expired. */
  'NEWSLETTER_SIGNUP_LINK_INVALID',
  'NEWSLETTER_SIGNUP_NOT_FOUND',
  /** Only a pending signup's confirmation email is sent again. */
  'NEWSLETTER_SIGNUP_NOT_PENDING',
  /** Too many submits from one place, or for one address, for now. */
  'NEWSLETTER_SIGNUP_TOO_MANY',
  'NEWSLETTER_TEMPLATE_LIMIT',
  'NEWSLETTER_TEMPLATE_NOT_FOUND',
  'NEWSLETTER_TEST_NO_ADDRESS',
  'NEWSLETTER_UNSUBSCRIBE_LINK_INVALID',
] as const
export type NewsletterErrorCode = (typeof NEWSLETTER_ERROR_CODES)[number]

/** The steps a draft still needs before it can go, in the order the page lists them. */
export const NEWSLETTER_SETUP_STEPS = ['recipients', 'sender', 'subject', 'content'] as const
export type NewsletterSetupStep = (typeof NEWSLETTER_SETUP_STEPS)[number]

export const newsletterMissingSteps = (
  campaign: Pick<NewsletterCampaignSummary, 'fromName' | 'hasContent' | 'listId' | 'sender' | 'subject'>,
): NewsletterSetupStep[] => {
  const missing: NewsletterSetupStep[] = []
  if (!campaign.listId) missing.push('recipients')
  if (!campaign.sender || !campaign.fromName.trim()) missing.push('sender')
  if (!campaign.subject.trim()) missing.push('subject')
  if (!campaign.hasContent) missing.push('content')
  return missing
}

/** The campaign's agent and where the choice came from, or nothing when nobody follows up. */
export const newsletterEffectiveAgent = (
  campaign: { agentId: string | null; listId: string | null },
  followUp: NewsletterFollowUp,
): { agentId: string; source: 'campaign' | 'default' | 'list' } | null => {
  if (campaign.agentId) return { agentId: campaign.agentId, source: 'campaign' }
  const forList = campaign.listId ? followUp.byList[campaign.listId] : undefined
  if (forList) return { agentId: forList, source: 'list' }
  if (followUp.defaultAgentId) return { agentId: followUp.defaultAgentId, source: 'default' }
  return null
}

/** Emails that reached a mail server and did not come back: what every rate is a share of. */
export const newsletterDelivered = (counts: NewsletterCampaignCounts): number =>
  Math.max(0, counts.sent - counts.bounced)

/**
 * The addresses in a sent email that are not the email itself, relative to
 * the API's public origin (`open`, `click`, `asset`, `unsubscribeApi`) or the
 * admin's (`unsubscribePage`). `token` is a recipient's or an asset's signed
 * token (`@nessie/team-admin` `newsletter-tokens`).
 */
export const NEWSLETTER_PUBLIC_PATHS = {
  asset: (token: string) => `/api/newsletter/assets/${token}`,
  click: (token: string, linkIndex: number) => `/api/newsletter/c/${token}/${linkIndex}`,
  open: (token: string) => `/api/newsletter/o/${token}.gif`,
  unsubscribeApi: (token: string) => `/api/newsletter/unsubscribe/${token}`,
  unsubscribePage: (token: string, scope: NewsletterUnsubscribeScope = 'list') =>
    `/newsletter/unsubscribe/${token}${scope === 'all' ? '?scope=all' : ''}`,
} as const

/** The worker job that sends a campaign's next batch (docs/standards/newsletter.md → "Sending"). */
export const NEWSLETTER_SEND_TOPIC = 'newsletter.send'
export const NewsletterSendJobSchema = z.object({ campaignId: z.string().uuid() }).strict()
export type NewsletterSendJob = z.infer<typeof NewsletterSendJobSchema>

/** The worker job that tells a campaign's follow-up agent what recipients did since it was last told. */
export const NEWSLETTER_FOLLOW_UP_TOPIC = 'newsletter.follow-up'
export const NewsletterFollowUpJobSchema = z.object({ campaignId: z.string().uuid() }).strict()
export type NewsletterFollowUpJob = z.infer<typeof NewsletterFollowUpJobSchema>

/** The internal event a follow-up agent is woken by (`internal-events/newsletter-activity.ts`). */
export const NEWSLETTER_ACTIVITY_EVENT = 'newsletter.activity'

/** What the list routes answer with; a single campaign, template or settings answers as itself. */
export const NewsletterCampaignsResponseSchema = z.object({
  campaigns: z.array(NewsletterCampaignSummarySchema),
}).strict()
export const NewsletterTemplatesResponseSchema = z.object({ templates: z.array(NewsletterTemplateSchema) }).strict()
export const NewsletterSendersResponseSchema = z.object({ senders: z.array(NewsletterSenderSchema) }).strict()
export const NewsletterAgentsResponseSchema = z.object({ agents: z.array(NewsletterAgentSchema) }).strict()
export const NewsletterContentWriteResultSchema = z.object({
  contentRevision: z.number().int().nonnegative(),
}).strict()
