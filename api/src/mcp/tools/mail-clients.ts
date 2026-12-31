import { createHash, randomUUID } from 'node:crypto'
import { CommsEmailStartInputSchema } from '@nessie/schemas'
import type { GrantedMailbox, McpMailComposePayload, McpMailRuntime } from '../mail-runtime.js'
import type { McpToolContext } from '../tool-context.js'
import { startClientsEmail } from './clients-send.js'
import { MAIL_UNAVAILABLE } from './mail-shared.js'

// A staged upload can belong to only one Clients message. A lost response
// must recover that message even when the caller omitted the optional key.
const sendKey = (endpointId: string, payload: McpMailComposePayload) => {
  if (payload.idempotencyKey) return payload.idempotencyKey
  if (!payload.attachmentIds?.length) return randomUUID()
  const hash = createHash('sha256')
    .update(JSON.stringify(['clients-mail', endpointId, payload.attachmentIds])).digest('hex')
  return [hash.slice(0, 8), hash.slice(8, 12), '8' + hash.slice(13, 16),
    '8' + hash.slice(17, 20), hash.slice(20, 32)].join('-')
}

export const sendEnrolledMail = async (
  context: McpToolContext, mail: McpMailRuntime, grant: GrantedMailbox,
  channel: { id: string; status: string; syncHealthCode: string },
  payload: McpMailComposePayload,
) => {
  const readOnly = channel.status === 'read_only'
  if (channel.status !== 'active' || channel.syncHealthCode !== 'healthy') {
    const repair = channel.syncHealthCode === 'monitor_needs_reauthorization'
      ? 'Reauthorise the channel monitor with nessie_clients_channel_access_set (monitor_set), then sync.'
      : 'Verify the mailbox connection and sync the channel with nessie_clients_channel_update.'
    return { code: readOnly ? 'CLIENTS_CHANNEL_READ_ONLY' : 'CLIENTS_CHANNEL_UNHEALTHY',
      error: repair + (readOnly ? ' Complete the handover with nessie_clients_channel_email_activate.' : '')
        + ' Verify canReply and health with nessie_clients_channel_list before retrying.',
      syncHealthCode: channel.syncHealthCode }
  }
  if (!context.scopes.includes('clients_send')) {
    return { code: 'CLIENTS_SEND_REQUIRED', error: 'Ask the person to grant clients_send for this Clients mailbox.' }
  }
  if (payload.providerThreadId || payload.inReplyTo || payload.replyAll) {
    return { code: 'CLIENTS_REPLY_REQUIRED', error: 'Use nessie_clients_reply_send on the existing conversation.' }
  }
  if (payload.bcc?.length || payload.documentIds?.length || payload.forwardedAttachments?.length
    || payload.format === 'rich') {
    return { code: 'VALIDATION_ERROR', error: 'Clients accepts plain text or Markdown, To, Cc and attachmentIds. '
      + 'Upload files with nessie_mail_file_upload. Bcc and rich HTML are unavailable.' }
  }
  const idempotencyKey = sendKey(channel.id, payload)
  const input = CommsEmailStartInputSchema.safeParse({
    endpointId: channel.id, to: payload.to[0], subject: payload.subject, body: payload.body,
    attachmentIds: payload.attachmentIds, idempotencyKey,
  })
  if (!input.success) return { code: 'VALIDATION_ERROR', error: input.error.issues[0]!.message }
  await mail.requireDeliverable?.(grant, { to: payload.to, cc: payload.cc })
  const authorized = async () => {
    const current = await mail.releaseGrants(true)
    if (!current?.some(row => row.grantId === grant.grantId
      && row.accountId === grant.accountId && row.canSend !== false)) {
      return false
    }
    const live = await mail.channelFor?.(grant)
    return live?.id === channel.id && live.status === 'active' && live.syncHealthCode === 'healthy'
  }
  if (!await authorized()) return MAIL_UNAVAILABLE
  const result = await startClientsEmail(context, {
    ...input.data, additionalTo: payload.to.slice(1), ...(payload.cc ? { cc: payload.cc } : {}),
    ...(payload.includeSignature !== undefined ? { includeSignature: payload.includeSignature } : {}),
  }, authorized)
  if ('error' in result) return result.code === 'NOT_FOUND'
    ? { code: 'CLIENTS_SEND_DENIED', error: 'A channel manager must grant you responder or manager access.' }
    : result
  return { status: result.deliveryState, messageId: result.messageId, conversationId: result.conversationId,
    idempotencyKey, dispatchedVia: 'clients', undoAvailable: false }
}
