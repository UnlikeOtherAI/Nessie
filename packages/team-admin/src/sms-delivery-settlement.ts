import type { Prisma } from '@prisma/client'
import { settleTwilioProviderStatus } from './twilio-delivery-settlement.js'

export const settleSmsProviderStatus = (tx: Prisma.TransactionClient, input: {
  clientRequestId: string; accountSid: string; messageSid: string; status: string; errorCode?: string | null; at?: Date
}) => settleTwilioProviderStatus(tx, { ...input, channel: 'sms' })
