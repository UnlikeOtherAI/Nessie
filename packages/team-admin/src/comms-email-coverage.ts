import type { Prisma, PrismaClient } from '@prisma/client'
import { ClientsEmailReplyCoverageSchema, type ClientsEmailReplyCoverage } from '@nessie/schemas'

type Database = Pick<PrismaClient | Prisma.TransactionClient, 'commsMessage' | 'commsStream'>
type CoverageInput = {
  organizationId: string; endpointId: string; conversationId: string; streamId: string; messageId: string
  messageIds: readonly string[]; expected?: ClientsEmailReplyCoverage['sources']
}

/** JSONB key order is irrelevant; ordered selected message IDs and source stamps must stay exact. */
export const commsEmailCoverageEqual = (stored: unknown, expected?: ClientsEmailReplyCoverage) => {
  if (!expected) return stored == null
  const parsed = ClientsEmailReplyCoverageSchema.safeParse(stored)
  return parsed.success && JSON.stringify(parsed.data.messageIds) === JSON.stringify(expected.messageIds)
    && JSON.stringify(parsed.data.sources.map(({ c, s, r, f }) => [c, s, r, f]))
      === JSON.stringify(expected.sources.map(({ c, s, r, f }) => [c, s, r, f]))
}

/** Resolve an exact same-sender, same-mailbox email set. Caller-specific ACLs stay at their owning boundaries. */
export const readCommsEmailCoverage = async (database: Database, input: CoverageInput) => {
  if (!input.messageIds.length || input.messageIds.length > 200 || !input.messageIds.includes(input.messageId)
    || new Set(input.messageIds).size !== input.messageIds.length) return null
  const anchor = await database.commsStream.findFirst({ where: { id: input.streamId, endpointId: input.endpointId,
    endpoint: { organizationId: input.organizationId, provider: 'email' } },
  select: { identityId: true, endpoint: { select: { teamId: true } } } })
  if (!anchor?.identityId) return null
  const rows = await database.commsMessage.findMany({ where: {
    id: { in: [...input.messageIds] }, kind: 'inbound', providerDeletedAt: null,
    stream: { endpointId: input.endpointId, identityId: anchor.identityId },
    conversation: { organizationId: input.organizationId,
      streams: { every: { stream: { endpointId: input.endpointId, identityId: anchor.identityId } } } },
  }, include: { conversation: true } })
  if (rows.length !== input.messageIds.length || !rows.some((row) => row.id === input.messageId
    && row.conversationId === input.conversationId && row.streamId === input.streamId)) return null
  const sources = [...new Map(rows.map((row) => [`${row.conversationId}:${row.streamId}`, {
    c: row.conversationId, s: row.streamId!, r: row.conversation.revision, f: row.conversation.sendFenceRevision,
  }])).values()].sort((a, b) => a.c.localeCompare(b.c) || a.s.localeCompare(b.s))
  if (input.expected && (input.expected.length !== sources.length || sources.some((source) =>
    !input.expected!.some((expected) => expected.c === source.c && expected.s === source.s
      && expected.r === source.r && expected.f === source.f)))) return null
  return { rows, coverage: { messageIds: [...input.messageIds], sources }, teamId: anchor.endpoint.teamId }
}
