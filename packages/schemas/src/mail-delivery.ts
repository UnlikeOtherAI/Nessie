import { z } from 'zod'
import { ConnectedMailSourceSchema } from './connected-mail.js'

/**
 * What became of one sent email, in words a person or a program can act on
 * (docs/standards/connected-mailboxes/delivery.md).
 *
 * - `held`: inside its Undo window.
 * - `sending`: handed to the mail server, no answer yet.
 * - `sent`: the mail server took it. A bounce can still follow.
 * - `bounced`: it left, and at least one recipient's server sent it back.
 * - `not_sent`: it never left. `reason` says why.
 * - `unknown`: the connection was lost while handing it over.
 * - `cancelled`: undone inside the window.
 */
export const MAIL_DELIVERY_STATES = [
  'held', 'sending', 'sent', 'bounced', 'not_sent', 'unknown', 'cancelled',
] as const
export const MailDeliveryStateSchema = z.enum(MAIL_DELIVERY_STATES)
export type MailDeliveryState = z.infer<typeof MailDeliveryStateSchema>

/** Read from SMTP codes and RFC 3463 statuses, never from a server's sentence. */
export const MAIL_DELIVERY_REASONS = [
  /** No such mailbox at that domain. */
  'address_not_found',
  /** The domain does not exist, or takes no mail. */
  'domain_not_found',
  'mailbox_full',
  'message_too_large',
  /** The recipient's server refused the sender or the message under its own rules. */
  'blocked',
  /** The servers kept trying and stopped. */
  'gave_up',
  /** The draft was changed or deleted in the mail app itself before it left. */
  'draft_changed',
  /** The sending mailbox's own server refused the sign-in. */
  'sign_in',
  /** The sending mailbox's own server could not be reached. */
  'server_unreachable',
  /** The person may no longer send from this mailbox, or it changed hands. */
  'access_ended',
  /** Refused with no status that says more. */
  'refused',
] as const
export const MailDeliveryReasonSchema = z.enum(MAIL_DELIVERY_REASONS)
export type MailDeliveryReason = z.infer<typeof MailDeliveryReasonSchema>

/** One recipient a mail came back from. */
export const MailBounceSchema = z.object({
  /** Null when the report names no address this side can read. */
  address: z.string().max(320).nullable(),
  reason: MailDeliveryReasonSchema,
  /** What the refusing server answered. Written by another server: untrusted text. */
  detail: z.string().max(500).nullable(),
  reportedAt: z.string().datetime(),
}).strict()
export type MailBounce = z.infer<typeof MailBounceSchema>

export const MailDeliverySchema = z.object({
  state: MailDeliveryStateSchema,
  /** Nothing more can change. A `sent` email becomes final when bounces are no longer watched for. */
  final: z.boolean(),
  /** Why it was not sent. */
  reason: MailDeliveryReasonSchema.nullable(),
  /** What the mail server answered. Written by another server: untrusted text. */
  detail: z.string().max(500).nullable(),
  bounces: z.array(MailBounceSchema).max(100),
  sendAfter: z.string().datetime().nullable(),
  sentAt: z.string().datetime().nullable(),
  /** Until when a returned email still changes this. Null when returns are not watched for. */
  watchedUntil: z.string().datetime().nullable(),
}).strict()
export type MailDelivery = z.infer<typeof MailDeliverySchema>

/** Why one address in a new email is refused before anything is accepted. */
export const MailUndeliverableDomainSchema = z.object({
  domain: z.string().min(1).max(253),
  /** `missing`: no such domain. `no_mail`: it exists and takes no mail. */
  problem: z.enum(['missing', 'no_mail']),
}).strict()
export type MailUndeliverableDomain = z.infer<typeof MailUndeliverableDomainSchema>

/** What a `mail_delivery` bell row carries for its words. Its recipient sent the email. */
export const MailDeliveryAlertMetadataSchema = z.object({
  outcome: z.enum(['bounced', 'not_sent', 'unknown']),
  source: ConnectedMailSourceSchema,
  accountId: z.string().uuid(),
  /** The address it was sent from. */
  account: z.string().max(320),
  /** The address it came back from, or the only one it was for. Null when neither is known to be the one. */
  recipient: z.string().max(320).nullable(),
  reason: MailDeliveryReasonSchema.nullable(),
}).strict()
export type MailDeliveryAlertMetadata = z.infer<typeof MailDeliveryAlertMetadataSchema>

/** One bell row per failed send, or per recipient an email came back from. */
export const mailDeliveryAlertKey = (actionId: string, about: string): string =>
  `mail-delivery:${actionId}:${about}`
