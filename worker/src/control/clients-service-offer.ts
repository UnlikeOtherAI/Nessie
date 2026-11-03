import type { Prisma, PrismaClient } from '@prisma/client'
import {
  COMMS_SERVICE_LIMITS,
  CommsServiceFieldsSchema,
  type CommsServiceApproval,
  type CommsServiceEffect,
  type CommsServiceFields,
  type CommsServiceIdentity,
} from '@nessie/schemas'

/*
 * The services a customer of one conversation may request
 * (docs/standards/clients-services.md → "The customer run"). One reader for the
 * three places that ask — the kickoff, `clients_services` and the website-chat
 * tool set — so none of them decides differently what is on offer: a service
 * of the conversation's own channel, not paused, whose stored fields still
 * parse, and on a website chat only one that keys on nobody (`identity:
 * none`), since a visitor is anonymous. The procedure is never read here: it
 * is the trusted service run's instructions, not something to show a stranger.
 */

type Reader = PrismaClient | Prisma.TransactionClient

export type OfferedService = {
  id: string
  name: string
  effect: CommsServiceEffect
  identity: CommsServiceIdentity
  approval: CommsServiceApproval
  fields: CommsServiceFields
  revision: number
}

/** The live services of one channel; `anonymous` is a website chat, which offers only `identity: none`. */
export const loadOfferedServices = async (
  client: Reader,
  input: { endpointId: string; anonymous: boolean },
): Promise<OfferedService[]> => {
  const rows = await client.commsEndpointService.findMany({
    where: { endpointId: input.endpointId, pausedAt: null, ...(input.anonymous ? { identity: 'none' as const } : {}) },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: COMMS_SERVICE_LIMITS.servicesPerEndpoint,
    select: { id: true, name: true, effect: true, identity: true, approval: true, fields: true, revision: true },
  })
  return rows.flatMap((row) => {
    const fields = CommsServiceFieldsSchema.safeParse(row.fields)
    return fields.success ? [{ ...row, fields: fields.data }] : []
  })
}

/** The channel a conversation's services come from: its first stream's, as every Clients reader resolves it. */
const conversationEndpoint = async (client: Reader, conversationId: string) => {
  const link = await client.commsConversationStream.findFirst({
    where: { conversationId },
    orderBy: { streamId: 'asc' },
    select: { stream: { select: { endpoint: { select: { id: true, provider: true } } } } },
  })
  return link?.stream.endpoint ?? null
}

/** The services a conversation's customer may request, by its channel. */
export const loadConversationServices = async (
  client: Reader,
  conversationId: string,
): Promise<OfferedService[]> => {
  const endpoint = await conversationEndpoint(client, conversationId)
  return endpoint
    ? loadOfferedServices(client, { endpointId: endpoint.id, anonymous: endpoint.provider === 'web' })
    : []
}

/**
 * Whether a website visitor's wake is offered the two service tools: only when
 * its widget's channel has a service that keys on nobody.
 */
export const websiteChatOffersServices = async (
  client: Reader,
  conversationId: string | null,
): Promise<boolean> => {
  if (!conversationId) return false
  const endpoint = await conversationEndpoint(client, conversationId)
  if (endpoint?.provider !== 'web') return false
  return (await loadOfferedServices(client, { endpointId: endpoint.id, anonymous: true })).length > 0
}
