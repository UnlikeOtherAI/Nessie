import { ApiClientError } from '@nessie/client-core'
import { isSmsCreditRefusal } from '../../../facades/sms/errors'

/*
 * What a refused reply means for the person and for their draft. Each code the
 * reply route documents gets its own sentence, and is matched before the
 * generic status branches: a Facebook window refusal is a 409 like a lost
 * claim, but "the conversation changed" would send the person looking for a
 * message that never arrived.
 *
 * The draft outcome follows whether the provider was ever asked:
 *   - `reset`: refused before any send — the words stay editable under a new
 *     request key;
 *   - `failed`: the provider refused it — terminal, retried only on purpose;
 *   - `delivery_unknown`: nobody knows — the key is kept so a check replays it.
 */

export type ReplyFailureMessage =
  | 'deliveryUnknown'
  | 'threadingUnavailable'
  | 'windowClosed'
  | 'tooLong'
  | 'needsReconnecting'
  | 'recipientUnavailable'
  | 'replyUnavailable'
  | 'replyChanged'
  | 'replyError'
  | 'filesUnavailable'
  | 'filesTooLarge'
  | 'filesUnsupported'
  | 'imessageMacOffline'
  | 'imessageOff'
  | 'imessageGroup'
  | 'imessageAssistantOnly'

export type ReplyFailure = {
  /** The sentence's key under `reader`. */
  message: ReplyFailureMessage
  draft: 'reset' | 'failed' | 'delivery_unknown'
  /** The sentence sends the person to the channel's page to repair it. */
  channelLink: boolean
  billingRecovery?: boolean
}

const byCode = new Map<string, ReplyFailure>([
  ['DELIVERY_UNKNOWN', { message: 'deliveryUnknown', draft: 'delivery_unknown', channelLink: false }],
  ['EMAIL_THREADING_UNAVAILABLE', { message: 'threadingUnavailable', draft: 'reset', channelLink: false }],
  ['REPLY_WINDOW_CLOSED', { message: 'windowClosed', draft: 'reset', channelLink: false }],
  ['MESSAGE_TOO_LONG', { message: 'tooLong', draft: 'reset', channelLink: false }],
  ['CHANNEL_NEEDS_RECONNECTING', { message: 'needsReconnecting', draft: 'failed', channelLink: true }],
  ['RECIPIENT_UNAVAILABLE', { message: 'recipientUnavailable', draft: 'failed', channelLink: false }],
  ['REPLY_UNAVAILABLE', { message: 'replyUnavailable', draft: 'reset', channelLink: true }],
  // The request key was already used for other words: a fresh key and a fresh read.
  ['SEND_KEY_REUSED', { message: 'replyChanged', draft: 'reset', channelLink: false }],
  // Refused before the claim: nothing was sent, and the files can be changed.
  ['ATTACHMENTS_UNAVAILABLE', { message: 'filesUnavailable', draft: 'reset', channelLink: false }],
  ['ATTACHMENTS_TOO_LARGE', { message: 'filesTooLarge', draft: 'reset', channelLink: false }],
  ['ATTACHMENTS_UNSUPPORTED', { message: 'filesUnsupported', draft: 'reset', channelLink: false }],
  // iMessage on the owner's Mac (docs/standards/imessage.md): each is refused before anything is sent.
  ['IMESSAGE_MAC_OFFLINE', { message: 'imessageMacOffline', draft: 'reset', channelLink: false }],
  ['IMESSAGE_OFF', { message: 'imessageOff', draft: 'reset', channelLink: false }],
  ['IMESSAGE_GROUP_REPLY', { message: 'imessageGroup', draft: 'reset', channelLink: false }],
  ['IMESSAGE_ASSISTANT_ONLY', { message: 'imessageAssistantOnly', draft: 'reset', channelLink: false }],
])

export const classifyReplyFailure = (cause: unknown): ReplyFailure => {
  if (isSmsCreditRefusal(cause)) return { message: 'replyError', draft: 'reset',
    channelLink: false, billingRecovery: true }
  if (!(cause instanceof ApiClientError)) {
    return { message: 'deliveryUnknown', draft: 'delivery_unknown', channelLink: false }
  }
  const known = cause.code ? byCode.get(cause.code) : undefined
  if (known) return known
  if (cause.status === 409) return { message: 'replyChanged', draft: 'reset', channelLink: false }
  if (cause.status === 422) return { message: 'replyError', draft: 'failed', channelLink: false }
  return { message: 'deliveryUnknown', draft: 'delivery_unknown', channelLink: false }
}
