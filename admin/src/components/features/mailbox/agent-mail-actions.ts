import type { EmailMessageRecord } from '@nessie/schemas'
import type { MailboxMessageAction } from '../../../facades/agent-mailbox/hooks'

/** What a manager may do with a received message, by where it sits. */
export const MESSAGE_ACTIONS: Record<EmailMessageRecord['folder'], readonly MailboxMessageAction[]> = {
  inbox: ['spam', 'block'], quarantine: ['release', 'spam', 'block'], spam: ['restore', 'block'],
  sent: [], screening: [],
}
export const ACTION_NOTICE: Record<MailboxMessageAction, string> = {
  spam: 'mailbox.markedSpam', block: 'mailbox.blocked', restore: 'mailbox.restored', release: 'mailbox.released',
}
export const ACTION_LABEL: Record<MailboxMessageAction, string> = {
  spam: 'mailbox.markSpam', block: 'mailbox.block', restore: 'mailbox.restore', release: 'mailbox.release',
}

export const deliveryLabel = (
  state: NonNullable<EmailMessageRecord['deliveryState']>, t: (key: string) => string,
): string => {
  switch (state) {
    case 'queued': return t('mail.deliveryQueued')
    case 'sending': return t('mail.deliverySending')
    case 'bounced': return t('mail.deliveryBounced')
    case 'complained': return t('mail.deliveryComplained')
    case 'delivery_unknown': return t('mail.deliveryUnknown')
    default: return ''
  }
}
