import {
  OUTREACH_RELEASE_CODES,
  outreachSettlementFor,
  type OutreachSettlement,
} from '@nessie/team-admin'

import type { OutreachChannelAnswer } from './channel-send.js'

/**
 * What a sender's answer makes of a recipient, read together with the
 * message its send key left behind (docs/standards/outreach.md → "Settle from
 * the answer"). Both senders write the message under the key in the claim
 * that comes before any provider call, so the message is the structural fact
 * of how far the send got: none means nothing was offered to anyone, `failed`
 * means the sender knows nothing left, and anything else may have left — and
 * is never sent again.
 */

export type OutreachKeyMessage = {
  id: string
  conversationId: string
  deliveryState: string | null
  deliveryErrorCode: string | null
}

/** The provider said no: its code on the message is the row's failure, and Twilio's 21610 a stop. */
const providerRefused = (message: OutreachKeyMessage, code: string): OutreachSettlement =>
  outreachSettlementFor({ code: 'PROVIDER_REJECTED', deliveryErrorCode: message.deliveryErrorCode ?? code,
    kind: 'refused' })

const mayHaveLeft = (): OutreachSettlement => outreachSettlementFor({ code: 'DELIVERY_UNKNOWN', kind: 'refused' })

export const outreachSettlementForAnswer = (
  answer: OutreachChannelAnswer, message: OutreachKeyMessage | null,
): OutreachSettlement => {
  if (answer.kind === 'held') return { failure: 'CONVERSATION_HELD', to: 'failed' }
  if (answer.kind === 'sent') {
    if (!message || message.deliveryState === 'delivery_unknown') return mayHaveLeft()
    return message.deliveryState === 'failed' ? providerRefused(message, 'PROVIDER_REJECTED')
      : outreachSettlementFor({ conversationId: message.conversationId, kind: 'sent', messageId: message.id })
  }
  if (!message) return outreachSettlementFor({ code: answer.code, kind: 'refused' })
  if (message.deliveryState !== 'failed') return mayHaveLeft()
  // Certain that nothing left. A refusal that means "not now" puts the row back; any other was the provider's no.
  return answer.code in OUTREACH_RELEASE_CODES || answer.code === 'ADDRESS_INVALID'
    ? outreachSettlementFor({ code: answer.code, kind: 'refused' }) : providerRefused(message, answer.code)
}

/** A provider's "no" about this message: three in a row with nothing accepted between pause the batch. */
export const isProviderRefusal = (message: OutreachKeyMessage | null, settlement: OutreachSettlement): boolean =>
  message?.deliveryState === 'failed' && (settlement.to === 'failed' || settlement.to === 'skipped')
