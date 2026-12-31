import type { MailDelivery, MailDeliveryReason, MailUndeliverableDomain } from '@nessie/schemas'

/** What became of an email, said to a program in one sentence it can pass on. */

const REASONS = {
  address_not_found: 'the address does not exist',
  domain_not_found: 'the domain does not exist or takes no email',
  mailbox_full: 'the recipient’s mailbox is full',
  message_too_large: 'the email is too large',
  blocked: 'the mail server blocked it',
  gave_up: 'the recipient’s mail server could not be reached',
  draft_changed: 'its draft was changed or deleted before it left',
  sign_in: 'the mailbox could not sign in; reconnect it in Channels › Inbox',
  server_unreachable: 'the mailbox’s own mail server did not respond',
  access_ended: 'this person may no longer send from the mailbox',
  refused: 'the mail server refused it',
} as const satisfies Record<MailDeliveryReason, string>

export const describeUndeliverable = (domains: readonly MailUndeliverableDomain[]): string =>
  domains.map(({ domain, problem }) => problem === 'missing'
    ? `${domain} does not exist.` : `${domain} does not receive email.`).join(' ')

export const describeMailDelivery = (delivery: MailDelivery): string => {
  switch (delivery.state) {
    case 'held':
      return `Not sent yet. It leaves at ${delivery.sendAfter ?? 'the end of its Undo window'}.`
    case 'sending':
      return 'The mail server is taking it now. Check again in a few seconds.'
    case 'sent':
      if (!delivery.watchedUntil) {
        return 'Sent. Returned email is not watched for in this mailbox: a delivery failure arrives in it as an email.'
      }
      return delivery.final ? 'Sent, and it has not come back.'
        : `Sent, and it has not come back so far. A returned email changes this until ${delivery.watchedUntil}.`
    case 'bounced':
      return `Came back: ${delivery.bounces.map(({ address, reason }) =>
        `${address ?? 'a recipient'} (${REASONS[reason]})`).join('; ')}.`
    case 'not_sent':
      return delivery.reason ? `Not sent: ${REASONS[delivery.reason]}.`
        : 'Not sent, and no reason was recorded.'
    case 'unknown':
      return 'The connection was lost while it was handed over, so it may or may not have been sent. '
        + 'Check the Sent folder before sending it again.'
    case 'cancelled':
      return 'Undone before it left. Nothing was sent.'
  }
}
