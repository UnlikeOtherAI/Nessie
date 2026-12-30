import { EmailAttachmentError } from '@nessie/runtime'
import {
  ClientsDispatchRequired, ConnectedMailError, GmailDraftError, MicrosoftDraftError, UndeliverableRecipientError,
  type GmailDraftErrorCode, type MicrosoftDraftErrorCode,
} from '@nessie/team-admin'

import { describeUndeliverable } from '../mail-delivery-text.js'
import { mailFailureCode } from './mail-shared.js'

/** Why an email or draft was refused, and what to do next. A program sees nothing else about it. */

const NOTHING_SENT = 'Nothing was sent.'
const CHECK_FIRST = 'It may or may not have been sent. Check the Sent folder before sending it again.'

const FAILURES = {
  busy: 'Another call is using this mailbox. Retry in a few seconds.',
  interrupted: 'The mailbox took too long to answer. Retry with the same idempotencyKey: it never sends twice.',
  retry: 'The request could not be completed. Retry with the same idempotencyKey: it never sends twice.',
  reconnect: `This mailbox has to sign in again. Reconnect it in Channels › Inbox. ${NOTHING_SENT}`,
  NEEDS_REAUTHORIZATION: `This mailbox has to sign in again. Reconnect it in Channels › Inbox. ${NOTHING_SENT}`,
  unavailable: `The mailbox, draft or message no longer exists or is not available. ${NOTHING_SENT}`,
  unsupported: `This mailbox does not allow this. ${NOTHING_SENT}`,
  search_again: `This idempotencyKey was already used for an email with other content. ${NOTHING_SENT} `
    + 'Check that email with nessie_mail_send_status, or use a new idempotencyKey for a new one.',
  too_large: `The email is larger than the mailbox allows. Remove files or reduce their size. ${NOTHING_SENT}`,
  INVALID_RECIPIENT: `An address, the subject or a reply reference is not valid in an email. ${NOTHING_SENT}`,
  DELIVERY_REJECTED: `The mailbox’s mail server refused the email or a recipient. ${NOTHING_SENT}`,
  DELIVERY_UNKNOWN: CHECK_FIRST,
  PROVIDER_FAILED: 'The mail provider did not complete this. Retry with the same idempotencyKey: it never sends twice.',
  DRAFT_NOT_FOUND: 'No such draft in this mailbox.',
  DRAFT_CHANGED: `The draft changed since it was read. ${NOTHING_SENT} Read it with nessie_mail_draft_get, `
    + 'then send it with its current contentFingerprint.',
  DRAFT_NOT_SENDABLE: 'This draft is being sent, was sent or discarded, or can only be edited in the provider’s own app.',
  SCOPE_MISSING: 'This account did not allow Nessie to do this. Reconnect it in Channels › Inbox and allow it.',
  CAPABILITY_BLOCKED: 'This was switched off for the account in Channels › Inbox.',
  MAILBOX_AGENT_NOT_ALLOWED: 'This account does not allow this use.',
  AMBIGUOUS_ACCOUNT: 'More than one connected account matches. Name one with its mailboxId.',
  GOOGLE_NOT_CONNECTED: 'This account is no longer connected. Reconnect it in Channels › Inbox.',
  MICROSOFT_NOT_CONNECTED: 'This account is no longer connected. Reconnect it in Channels › Inbox.',
  INVALID_MESSAGE: `The provider does not accept this email. Check its addresses, subject and files. ${NOTHING_SENT}`,
} satisfies Record<GmailDraftErrorCode | MicrosoftDraftErrorCode, string> & Record<string, string>

const failureText = (code: string): string =>
  code in FAILURES ? FAILURES[code as keyof typeof FAILURES] : FAILURES.retry

export const composeFailure = (error: unknown): { code: string; error: string } & Record<string, unknown> => {
  if (error instanceof ClientsDispatchRequired) {
    return { code: 'CLIENTS_CHANNEL_CHANGED',
      error: 'Channel enrolment changed. Check nessie_clients_channel_list and retry with the same idempotencyKey.' }
  }
  if (error instanceof EmailAttachmentError) {
    return { code: error.code, error: error.code === 'ATTACHMENTS_TOO_LARGE'
      ? 'Attachments exceed 25 MiB combined. Remove files or reduce their size.'
      : 'Choose up to 10 distinct, readable files in the sending team. Files from other teams cannot be attached.' }
  }
  if (error instanceof UndeliverableRecipientError) {
    return { code: error.code, domains: error.domains,
      error: `${describeUndeliverable(error.domains)} ${NOTHING_SENT} Correct the address.` }
  }
  const code = mailFailureCode(error)
  return {
    code,
    error: failureText(code),
    ...(error instanceof ConnectedMailError && error.actionId ? { actionId: error.actionId } : {}),
  }
}
