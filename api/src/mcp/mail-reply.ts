import { normalizeAddress, normalizeMessageId, replySubject } from '@nessie/agent-mail'
import { mailReplyRecipients, type ConnectedMailConversation, type ConnectedMailMessage } from '@nessie/schemas'

/**
 * Who a program's reply goes to and which conversation it joins, read from the
 * email itself (docs/standards/connected-mailboxes/mcp.md). The program names
 * the conversation; it never has to work out the address.
 */

type Message = ConnectedMailMessage

export type MailReplyRequest = {
  /** The answered message: its `messageId` or `rfcMessageId`. Without it, the newest one somebody else wrote. */
  inReplyTo?: string
  replyAll?: boolean
  to?: string[]
  cc?: string[]
  subject?: string
}

export type MailReplyPlan = {
  to: string[]
  cc?: string[]
  subject: string
  /** The provider's own id of the answered message. */
  messageId: string
  inReplyTo?: string
  references?: string[]
}

export type MailReplyRefusal = { code: string; error: string; replyTo?: string }

const isOwn = (message: Message, own: string): boolean =>
  message.from !== null && normalizeAddress(message.from) === normalizeAddress(own)

/** The one address a reply to this message goes to; null for the mailbox's own message. */
export const mailReplyAddress = (message: Message, own: string): string | null =>
  isOwn(message, own) ? null : mailReplyRecipients(message, own).to[0] ?? null

const answeredMessage = (messages: readonly Message[], own: string, wanted?: string): Message | undefined => {
  if (wanted) {
    const id = normalizeMessageId(wanted)
    return messages.find(message => message.id === wanted
      || (id !== null && normalizeMessageId(message.messageId) === id))
  }
  const written = messages.filter(message => !message.deliveryReport)
  return written.filter(message => !isOwn(message, own)).at(-1) ?? written.at(-1)
}

export const planMailReply = (
  conversation: Pick<ConnectedMailConversation, 'messages'>, ownAddress: string, request: MailReplyRequest,
): { plan: MailReplyPlan } | { refusal: MailReplyRefusal } => {
  const message = answeredMessage(conversation.messages, ownAddress, request.inReplyTo)
  if (!message) {
    return { refusal: { code: 'REPLY_MESSAGE_NOT_FOUND', error: request.inReplyTo
      ? 'No message in this conversation has that inReplyTo. Pass a messageId or rfcMessageId from '
        + 'nessie_mail_thread_get, or leave inReplyTo out to answer the newest message.'
      : 'This conversation holds no message to answer.' } }
  }
  const mode = request.replyAll ? 'all' as const : 'sender' as const
  // Answering one's own message writes to the people it went to.
  const planned = isOwn(message, ownAddress)
    ? { ...mailReplyRecipients(message, ownAddress, 'all'), ...(request.replyAll ? {} : { cc: [] }) }
    : mailReplyRecipients(message, ownAddress, mode)
  const replyTo = mailReplyAddress(message, ownAddress)
  const sender = normalizeAddress(message.from)
  if (request.to && replyTo && sender && replyTo !== sender
    && request.to.includes(sender) && !request.to.includes(replyTo)) {
    return { refusal: { code: 'REPLY_ADDRESS_DIFFERS', replyTo,
      error: `${sender} asks for replies at ${replyTo}, so nothing was sent. Leave out \`to\` to answer there. `
        + `To write to ${sender} anyway, send a new email without replyToThreadRef.` } }
  }
  const to = request.to ?? planned.to
  if (to.length === 0 || to.length > 50) {
    return { refusal: { code: 'REPLY_ADDRESS_UNREADABLE',
      error: 'The addresses this message asks replies at could not be read. Pass `to` with the right one.' } }
  }
  const cc = request.cc ?? planned.cc.filter(address => !to.includes(address)).slice(0, 50)
  const chain = message.replyReferences ?? []
  return { plan: {
    to,
    ...(cc.length ? { cc } : {}),
    subject: (request.subject ?? replySubject(message.subject)).slice(0, 500),
    messageId: message.id,
    ...(message.messageId ? { inReplyTo: chain.at(-1) ?? message.messageId } : {}),
    ...(chain.length ? { references: chain } : {}),
  } }
}
