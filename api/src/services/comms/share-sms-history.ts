import { createHash } from 'node:crypto'
import { stableStringify } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import { personalSmsOwnerHome, resolveContactIdentity, SmsE164 } from '@nessie/team-admin'

type Source = { allocationId: string; numberId: string; accountSid: string; ownerSubject: string; ownerId: string;
  endpoint: { id: string; organizationId: string; teamId: string; externalAccountId: string; address: string } }
type HistoryRow = { sender: string; body: string; providerId: string; received: Date; replyId: string | null;
  replyBody: string | null; replyAt: Date | null; sent: Prisma.JsonValue }

const deliveredReply = (row: HistoryRow, source: Source) => {
  if (!row.replyBody || !row.replyId || !row.replyAt || !row.sent || typeof row.sent !== 'object' || Array.isArray(row.sent)) return null
  const { fingerprint, providerMessageId, ...binding } = row.sent
  if (typeof providerMessageId !== 'string' || !providerMessageId || binding.dispatchId !== row.replyId
    || binding.from !== source.endpoint.address || binding.to !== row.sender || binding.accountSid !== source.accountSid
    || binding.teamId !== source.endpoint.teamId || binding.allocationId !== source.allocationId) return null
  // The assistant may have edited its message later. Only publish the text Twilio actually received.
  const matches = [false, true].some(smartEncoding => createHash('sha256').update(stableStringify({
    ...binding, body: row.replyBody, smartEncoding })).digest('hex') === fingerprint)
  return matches ? { providerMessageId, body: row.replyBody, occurredAt: row.replyAt } : null
}

/**
 * PA threads stay in their private home. Sharing selects signed outside-sender
 * receipts and confirmed wire replies only.
 */
export const publishSmsHistory = async (tx: Prisma.TransactionClient, source: Source, sharedAt: Date) => {
  const { endpoint } = source
  const home = await personalSmsOwnerHome(tx, { ...endpoint, ownerSubject: source.ownerSubject })
  if (!home || home.ownerUserId !== source.ownerId) return
  const history = await tx.$queryRaw<HistoryRow[]>`SELECT DISTINCT ON (r.id)
    r.fields->>'From' AS sender, r.fields->>'Body' AS body, r.message_sid AS "providerId",
    (r.fields->>'nessieOccurredAt')::timestamptz AS received, a.id AS "replyId", a.content AS "replyBody",
    a.created_at AS "replyAt", op.input AS sent
    FROM sms_receipts r JOIN messages m ON m.client_message_id IN ('sms-inbox:' || r.id, 'personal-sms:' || r.id || ':inbound')
    JOIN threads t ON t.id = m.thread_id
    LEFT JOIN messages a ON a.thread_id=t.id AND a.client_message_id='personal-sms:' || r.id || ':reply'
    LEFT JOIN sms_operations op ON op.organization_id=${endpoint.organizationId}::uuid AND op.number_id=${source.numberId}::uuid
      AND op.key=a.id AND op.kind='personal_reply' AND op.state='succeeded'
    WHERE t.channel_id=${home.id}::uuid AND t.metadata->>'personalSmsAllocationId'=${source.allocationId}
      AND (t.metadata->>'personalSmsPassive'='true' OR (t.metadata->>'personalSmsScope'='personal_guest'
        AND t.metadata->>'personalSmsSenderSubject'=r.sender_subject))
      AND NOT(t.metadata ? 'personalGuestBookingRequestId')
      AND r.allocation_id=${source.allocationId}::uuid AND r.account_sid=${source.accountSid}
      AND r.kind='inbound' AND r.personal_owner_sub=${source.ownerSubject}
      AND r.sender_admission_status='admitted' AND r.sender_access_scope='personal_guest'
      AND r.sender_subject IS NOT NULL AND r.sender_subject<>${source.ownerSubject}
      AND r.fields->>'To'=${endpoint.address} AND r.fields->>'Body' IS NOT NULL
      AND r.fields->>'nessieOccurredAt' IS NOT NULL AND r.fields->>'nessieRecovered' IS DISTINCT FROM 'true'
      AND NOT EXISTS (SELECT 1 FROM messages member JOIN sms_receipts receipt ON
        member.client_message_id IN ('sms-inbox:' || receipt.id, 'personal-sms:' || receipt.id || ':inbound')
        WHERE member.thread_id=t.id AND (receipt.sender_subject=${source.ownerSubject}
          OR receipt.sender_access_scope='personal_owner' OR EXISTS (SELECT 1 FROM sms_operations booking
            WHERE booking.number_id=${source.numberId}::uuid AND booking.kind='personal_booking'
              AND booking.input->>'receiptId'=receipt.id::text)))
    ORDER BY r.id, a.id NULLS LAST`
  const grouped = new Map<string, HistoryRow[]>()
  for (const row of history) {
    if (!SmsE164.safeParse(row.sender).success || row.received >= sharedAt) continue
    const group = grouped.get(row.sender) ?? []
    group.push(row)
    grouped.set(row.sender, group)
  }
  for (const [sender, rows] of grouped) {
    const identity = await resolveContactIdentity(tx, endpoint, { provider: 'sms', number: sender }, sharedAt)
    const stream = await tx.commsStream.upsert({ where: { endpointId_externalStreamId: { endpointId: endpoint.id,
      externalStreamId: sender } },
      update: {}, create: { endpointId: endpoint.id, externalStreamId: sender, customerAddress: sender,
        identityId: identity?.id,
        conversations: { create: { conversation: { create: { organizationId: endpoint.organizationId, topic: sender, state: 'resolved' } } } } },
      include: { conversations: { select: { conversationId: true } } } })
    const conversationId = stream.conversations[0]?.conversationId
    if (!conversationId || stream.conversations.length !== 1) throw new Error('SMS_HISTORY_STREAM_UNAVAILABLE')
    const messages: Prisma.CommsMessageCreateManyInput[] = []
    for (const row of rows) {
      const base = { streamId: stream.id, conversationId, importedAt: sharedAt }
      messages.push({ ...base, kind: 'inbound', body: row.body, providerMessageId: row.providerId, occurredAt: row.received })
      const sent = deliveredReply(row, source)
      if (sent) messages.push({ ...base, ...sent, kind: 'outbound', deliveryState: 'sent' })
    }
    await tx.commsMessage.createMany({ data: messages, skipDuplicates: true })
    const latest = await tx.commsMessage.findFirstOrThrow({ where: { conversationId, kind: { in: ['inbound', 'outbound'] } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true, kind: true } })
    await tx.commsConversation.update({ where: { id: conversationId }, data: { latestMessageAt: latest.occurredAt,
      state: latest.kind === 'inbound' ? 'needs_reply' : 'waiting_on_customer',
      oldestNeedsReplyAt: latest.kind === 'inbound' ? latest.occurredAt : null } })
  }
}
