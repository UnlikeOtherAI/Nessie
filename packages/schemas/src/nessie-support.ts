import { z } from 'zod'

/*
 * Nessie Support: a person reports a serious Nessie problem from any chat and
 * the people who make Nessie answer them in a private direct message
 * (docs/standards/nessie-support.md).
 */

/** The agent tool that offers the report card. */
export const NESSIE_SUPPORT_REPORT_TOOL = 'nessie_report_offer'

/**
 * The UnlikeOtherAuthenticator feature flag that turns the offer on. Enabled
 * unless UOA answers with an explicit `false` (resolveInlineCustomerSupport).
 */
export const INLINE_CUSTOMER_SUPPORT_FLAG = 'inline_customer_support'

/**
 * Every agent's one line on when to offer a report. It names the tool rather
 * than depending on it, so the shared prompt anchor stays the same whether or
 * not this run holds the tool.
 */
export const NESSIE_SUPPORT_REPORT_INSTRUCTION = 'When Nessie itself seriously fails someone on your team '
  + '(wrong or lost data, work they cannot finish, the same failure again) or they ask to report a Nessie '
  + 'problem, fix it or give a way round it first; then, if you hold nessie_report_offer, call it once with a '
  + 'short factual report of only what was said or seen. Never for grumbles, preferences or questions.'

/** The display name the reporter sees on our replies and on their direct message. */
export const NESSIE_SUPPORT_NAME = 'Nessie Support'

/**
 * The `systemSlug` of each organisation's Nessie Support author: the agent our
 * replies are posted as. It has no global-agent blueprint, runs nothing, and is
 * nobody's agent to open, list or pick.
 */
export const NESSIE_SUPPORT_AGENT_SLUG = 'nessie-support'

/** The longest report a person can send, and the longest reply line it is shown as. */
export const NESSIE_SUPPORT_REPORT_MAX_CHARS = 4000

export const NessieReportOfferInputSchema = z.object({
  report: z.string().trim().min(1).max(NESSIE_SUPPORT_REPORT_MAX_CHARS),
}).strict()
export type NessieReportOfferInput = z.infer<typeof NessieReportOfferInputSchema>

/** The card's actions. `send` carries the edited report in the `report` field. */
export const NESSIE_SUPPORT_CARD_SEND = 'send'
export const NESSIE_SUPPORT_CARD_DECLINE = 'decline'
export const NESSIE_SUPPORT_CARD_FIELD = 'report'

/**
 * The server-owned binding of a report card (`AgentCard.supportReport`). Only
 * `nessie_report_offer` writes it; the draft lives here, not in the card's
 * spec, so it reaches the reporter alone and never the channel's message text.
 */
export const NessieSupportCardRequestSchema = z.object({
  teamId: z.string().uuid(),
  agentName: z.string().trim().min(1).max(200),
  draft: z.string().trim().min(1).max(NESSIE_SUPPORT_REPORT_MAX_CHARS),
  outcome: z.enum(['declined', 'sent']).optional(),
  feedbackId: z.string().uuid().optional(),
  supportChannelId: z.string().uuid().optional(),
}).strict()
export type NessieSupportCardRequest = z.infer<typeof NessieSupportCardRequestSchema>

/**
 * What one viewer of a report card may see. The reporter gets the draft while
 * the card is open, the text they sent and the way to their direct message;
 * everyone else gets only the reporter's name and the outcome.
 */
export const NessieSupportCardPresenterSchema = z.object({
  outcome: z.enum(['open', 'declined', 'sent', 'replied']),
  reporter: z.boolean(),
  reporterName: z.string().nullable(),
  draft: z.string().optional(),
  sentText: z.string().optional(),
  supportChannelId: z.string().uuid().optional(),
}).strict()
export type NessieSupportCardPresenter = z.infer<typeof NessieSupportCardPresenterSchema>

/** The contact list every reporter is added to, in the support team's Clients. */
export const NESSIE_SUPPORT_CONTACT_LIST_NAME = 'Nessie customers'

/** What came with a report, shown beside it in our Inbox. */
export const NessieSupportProvenanceSchema = z.object({
  agentName: z.string().max(200).optional(),
  appVersion: z.string().max(100).optional(),
  device: z.string().max(300).optional(),
}).strict()
export type NessieSupportProvenance = z.infer<typeof NessieSupportProvenanceSchema>

/**
 * A message in a reporter's Nessie Support direct message, to file with Nessie
 * Support. A report sent from a card carries the reporter's current
 * UnlikeOtherAuthenticator name and email, read with their session at Send,
 * and what came with it; a later message in the direct message carries neither
 * and is filed under what the first one recorded.
 */
export const NESSIE_SUPPORT_RELAY_TOPIC = 'nessie_support.relay'
export const NessieSupportRelayJobPayloadSchema = z.object({
  messageId: z.string().uuid(),
  reporter: z.object({
    name: z.string().max(200).nullable(),
    email: z.string().max(320).nullable(),
  }).strict().optional(),
  provenance: NessieSupportProvenanceSchema.optional(),
}).strict()
export type NessieSupportRelayJobPayload = z.infer<typeof NessieSupportRelayJobPayloadSchema>

/** A reporter becomes a person in our CRM, once per reporter link. */
export const NESSIE_SUPPORT_CRM_CAPTURE_TOPIC = 'nessie_support.crm_capture'
export const NessieSupportCrmCaptureJobPayloadSchema = z.object({ linkId: z.string().uuid() }).strict()
export type NessieSupportCrmCaptureJobPayload = z.infer<typeof NessieSupportCrmCaptureJobPayloadSchema>

/** The reporter facts our Inbox shows beside a Nessie Support conversation. */
export const NessieSupportReporterSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  teamName: z.string().nullable(),
  organizationName: z.string().nullable(),
  provenance: NessieSupportProvenanceSchema.nullable(),
}).strict()
export type NessieSupportReporter = z.infer<typeof NessieSupportReporterSchema>
