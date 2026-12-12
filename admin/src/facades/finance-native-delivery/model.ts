import { FinanceMailSendSchema, type FinanceMailSend, type FinanceMailStatus } from '@nessie/schemas/finance-native-legal'

export function reviewFinanceMail(status: FinanceMailStatus, pdfSha256: string, selectedSender: string,
  body: string): FinanceMailSend | null {
  if (status.blocked) return null
  const attempt = status.attempt
  const sender = status.senders.find(candidate => candidate.id === (attempt?.senderId ?? selectedSender))
  if (!sender || !status.recipient || attempt && (!attempt.canRetry || attempt.state !== 'ready'
    || sender.address !== attempt.from || status.recipient !== attempt.to)) return null
  const review = FinanceMailSendSchema.safeParse({
    senderId: sender.id, sender: sender.address, recipient: status.recipient,
    subject: attempt?.subject ?? status.number, body: attempt?.body ?? body, pdfSha256,
  })
  return review.success ? review.data : null
}

export function financeMailAction(status: FinanceMailStatus | undefined, review: FinanceMailSend | null) {
  if (!status) return null
  const state = status.attempt?.state
  if (state === 'accepted') return 'record'
  if (state === 'unknown' || state === 'sending') return 'check'
  if (state === 'recorded' || status.blocked || !review) return null
  return state === 'ready' ? 'retry' : 'review'
}
