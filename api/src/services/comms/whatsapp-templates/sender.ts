import type { Prisma } from '@prisma/client'

/**
 * The channel a WhatsApp wording is submitted through: an active team number
 * whose business account the provider registers templates under. A number
 * connected under Customer channels (Embedded Signup) is never one. Submit and
 * the endpoint list's `canSubmitWhatsAppTemplate` both read this rule, so no
 * app offers a submission the route would refuse.
 */
export const WHATSAPP_SUBMISSION_CHANNEL = {
  provider: 'whatsapp', status: 'active', whatsAppConnection: null, personalOwnerUserId: null,
} as const satisfies Prisma.CommsEndpointWhereInput

export const isWhatsAppSubmissionChannel = (endpoint: {
  provider: string; status: string; whatsAppConnection: unknown; personalOwnerUserId: string | null
}): boolean => endpoint.provider === WHATSAPP_SUBMISSION_CHANNEL.provider
  && endpoint.status === WHATSAPP_SUBMISSION_CHANNEL.status
  && endpoint.whatsAppConnection === WHATSAPP_SUBMISSION_CHANNEL.whatsAppConnection
  && endpoint.personalOwnerUserId === WHATSAPP_SUBMISSION_CHANNEL.personalOwnerUserId
