import { Prisma } from '@prisma/client'
import { normalizeOutboundAddress, statusNamesDeadAddress } from '@nessie/agent-mail'
import { parseOutboxEmailAddresses, type ConnectedMailMessage } from '@nessie/schemas'

import { addNewsletterSuppression, newsletterSkippedEmails, normalizeNewsletterEmail } from '../newsletter-suppression.js'

/** A report belongs to the reviewed primary To, which may differ from the original draft.
 * Older reports predate the shared suppression row. Include them without rewriting history. */
export async function outboxBlockedEmails(tx: Prisma.TransactionClient, teamId: string, emails: readonly string[]) {
  const normalized = [...new Set(emails.map(normalizeNewsletterEmail))]
  const blocked = new Set((await newsletterSkippedEmails(tx, { emails: normalized, teamId, listId: null })).keys())
  const remaining = normalized.filter(email => !blocked.has(email))
  if (!remaining.length) return blocked
  const rows = await tx.$queryRaw<{ email: string }[]>(Prisma.sql`
    SELECT DISTINCT address AS email FROM (
      SELECT lower(substring(coalesce(email_to, recipient_address) from '[^,;[:space:]]+')) AS address
      FROM outbox_items
      WHERE team_id = ${teamId}::uuid AND channel = 'email' AND delivery_report = 'failed_address'
        AND status IN ('sent', 'sending')
    ) AS bounced WHERE address IN (${Prisma.join(remaining)})`)
  for (const row of rows) blocked.add(row.email)
  return blocked
}

/** Mailbox sync keeps the report itself. Only its structured recipient outcome reaches the Outbox. */
export const recordOutboxDeliveryReport = async (tx: Prisma.TransactionClient, input: {
  connectionId: string; endpointId: string; teamId: string; report: NonNullable<ConnectedMailMessage['deliveryReport']>
}) => {
  const { action, finalRecipient, originalMessageId, status } = input.report
  const address = normalizeOutboundAddress(finalRecipient)
  if (!originalMessageId || !address || !action || !status) return
  const valid = action === 'failed' ? /^[45]\./.test(status) : action === 'delayed' ? status.startsWith('4.')
    : ['delivered', 'relayed', 'expanded'].includes(action) && status.startsWith('2.')
  if (!valid) return
  const attempt = await tx.mailboxSendAction.findUnique({ where: { connectionId_messageId: {
    connectionId: input.connectionId, messageId: originalMessageId,
  } }, select: { clientRequestId: true } })
  if (!attempt) return
  const item = await tx.outboxItem.findUnique({ where: { sendKey: attempt.clientRequestId },
    select: { id: true, organizationId: true, teamId: true, channel: true, endpointId: true,
      emailSenderEndpointId: true, recipientAddress: true, emailTo: true, emailCc: true, status: true } })
  if (!item || item.teamId !== input.teamId || item.channel !== 'email'
    || (item.emailSenderEndpointId ?? item.endpointId) !== input.endpointId) return
  const reviewed = parseOutboxEmailAddresses(item.emailTo ?? item.recipientAddress, 'to')
  if (!reviewed.success || !['sending', 'sent'].includes(item.status)) return
  const primary = normalizeOutboundAddress(reviewed.data?.[0]) === address
  if (action === 'failed' && statusNamesDeadAddress(status)) {
    // A copy can bounce independently of the primary. Never suppress a forwarded address.
    const cc = parseOutboxEmailAddresses(item.emailCc ?? '', 'cc')
    if (!primary && ![...(reviewed.data ?? []), ...(cc.success ? cc.data ?? [] : [])]
      .some(recipient => normalizeOutboundAddress(recipient) === address)) return
    await addNewsletterSuppression(tx, { organizationId: item.organizationId, teamId: item.teamId,
      email: address, kind: 'bounced', listId: null })
  }
  if (!primary) return
  const earlier = ['delivery_unknown', 'delayed', 'relayed', 'expanded']
  if (action === 'failed') earlier.push('delivered')
  let outcome = action
  if (action === 'failed') {
    if (statusNamesDeadAddress(status)) outcome = 'failed_address'
    else if (/^[45]\.2\.2$/.test(status)) outcome = 'failed_full'
    else if (/^[45]\.7\./.test(status)) outcome = 'failed_policy'
    else if (status.startsWith('4.')) outcome = 'failed_temporary'
  }
  await tx.outboxItem.updateMany({ where: { id: item.id, teamId: input.teamId,
    sendKey: attempt.clientRequestId,
    status: { in: ['sending', 'sent'] }, OR: [{ deliveryReport: null }, { deliveryReport: { in: earlier } }],
  }, data: { deliveryReport: outcome } })
}
