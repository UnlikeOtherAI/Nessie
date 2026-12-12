import type { PrismaClient } from '@prisma/client'

/**
 * Housekeeping for the two public pairing doorways.
 *
 * `POST /mcp/oauth/register` and `GET /mcp/oauth/authorize` (and the device
 * grant's start) write a row for anybody who calls them, before anybody has
 * decided anything — that is what lets ChatGPT or Claude connect without
 * prior arrangement. Rate limits bound how fast those rows arrive; this bounds
 * how long they stay.
 */

/**
 * A day past its expiry. Long enough that a code presented again shortly after
 * it lapsed still finds its request and revokes what it minted (OAuth 2.1
 * §4.1.3); nothing reads a request after that.
 */
const REQUEST_RETENTION_MS = 24 * 60 * 60_000

/**
 * Thirty days for a registered client that never produced a credential. One
 * that ever did is kept as long as any of its credentials exist, revoked ones
 * included, because a refresh is honoured only for the client it was issued
 * to: deleting it would sign that program out.
 */
const UNUSED_CLIENT_RETENTION_MS = 30 * 24 * 60 * 60_000

export const sweepAgentAuthorizations = async (
  prisma: PrismaClient,
  now = new Date(),
): Promise<{ clients: number; requests: number }> => {
  const requests = await prisma.agentAuthorizationRequest.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - REQUEST_RETENTION_MS) } },
  })
  const clients = await prisma.agentOAuthClient.deleteMany({
    where: {
      authorizationRequests: { none: {} },
      createdAt: { lt: new Date(now.getTime() - UNUSED_CLIENT_RETENTION_MS) },
      credentials: { none: {} },
    },
  })
  return { clients: clients.count, requests: requests.count }
}
