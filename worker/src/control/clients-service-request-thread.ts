import type { Prisma, PrismaClient } from '@prisma/client'
import { CONVERSATION_TITLE_MAX_CHARS } from '@nessie/schemas'

/*
 * A customer service request's own thread in its channel's agent activity room
 * (docs/standards/clients-services.md → "The customer run"). It is written with
 * the request, for every request, so the team has one place that holds the
 * proposal, an `ask` service's approval card and later the service run: the
 * run is started in this thread, never in the customer's conversation thread,
 * and finds it by the request id in its metadata. Like an internal event's
 * subject thread, it is a conversation with the channel's agent, opened by
 * nobody.
 */

export const CLIENTS_SERVICE_REQUEST_THREAD_KEY = 'clientsServiceRequest'

const title = (serviceName: string, customer: string): string => {
  const text = `${serviceName} · ${customer}`.replace(/\s+/g, ' ').trim()
  return text.length <= CONVERSATION_TITLE_MAX_CHARS ? text : `${text.slice(0, CONVERSATION_TITLE_MAX_CHARS - 1)}…`
}

/** A new thread for one request, in the caller's transaction (which holds the endpoint's lock). */
export const createClientsServiceRequestThread = async (
  tx: Prisma.TransactionClient,
  input: { roomChannelId: string; agentId: string; requestId: string; serviceName: string; customerLabel: string },
): Promise<{ id: string }> => tx.thread.create({
  data: {
    agentId: input.agentId,
    channelId: input.roomChannelId,
    startedByUserId: null,
    title: title(input.serviceName, input.customerLabel),
    metadata: { [CLIENTS_SERVICE_REQUEST_THREAD_KEY]: { requestId: input.requestId } },
  },
  select: { id: true },
})

/** The request's thread, looked up in its channel's room. */
export const findClientsServiceRequestThread = (
  client: PrismaClient | Prisma.TransactionClient,
  input: { roomChannelId: string; requestId: string },
): Promise<{ id: string } | null> => client.thread.findFirst({
  where: {
    channelId: input.roomChannelId,
    metadata: { path: [CLIENTS_SERVICE_REQUEST_THREAD_KEY, 'requestId'], equals: input.requestId },
  },
  select: { id: true },
})
