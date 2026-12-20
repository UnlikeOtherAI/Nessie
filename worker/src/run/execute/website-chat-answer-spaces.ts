import type { Prisma } from '@prisma/client'
import { knowledgeSpaceInTeamWhere } from '@nessie/db'

/*
 * The document folders a website chat's agent answers from
 * (docs/plans/2026-10-16-website-chat/api.md → "The public-run boundary").
 * The widget lists them (`CommsWebsiteChatWidget.answerSpaceIds`); a listed
 * folder counts only while it is still a live knowledge space of the
 * endpoint's team that the whole team can read (`team` or `organization`
 * visibility, as the admin's picker offers) and that is not restricted, which
 * no agent reads. It is rechecked on every read, so one deleted, moved to
 * another team, narrowed or restricted since a manager chose it is never read
 * and never named. The widget's order is kept: it is the order its page shows.
 */

type Reader = Pick<Prisma.TransactionClient, 'commsWebsiteChatWidget' | 'knowledgeSpace'>

export type WebsiteChatAnswerSpace = { id: string; name: string }

export const loadWebsiteChatAnswerSpaces = async (
  client: Reader,
  endpointId: string,
): Promise<WebsiteChatAnswerSpace[]> => {
  const widget = await client.commsWebsiteChatWidget.findUnique({
    where: { endpointId },
    select: { answerSpaceIds: true, endpoint: { select: { organizationId: true, teamId: true } } },
  })
  if (!widget || widget.answerSpaceIds.length === 0) return []
  const spaces = await client.knowledgeSpace.findMany({
    where: {
      id: { in: widget.answerSpaceIds },
      organizationId: widget.endpoint.organizationId,
      deletedAt: null,
      visibility: { in: ['team', 'organization'] },
      sensitivityTier: { not: 'restricted' },
      AND: [knowledgeSpaceInTeamWhere(widget.endpoint.teamId, null)],
    },
    select: { id: true, name: true },
  })
  const byId = new Map(spaces.map((space) => [space.id, space]))
  return [...new Set(widget.answerSpaceIds)].flatMap((id) => byId.get(id) ?? [])
}

type ConversationReader = Reader & Pick<Prisma.TransactionClient, 'commsConversationStream'>

/**
 * The folders of a conversation a website visitor wrote in, or null when none
 * of its streams is on a `web` endpoint. Decided from the record, never from
 * what a run was told. A conversation reached through more than one website
 * chat keeps only what every one of them lists.
 */
export const loadWebsiteChatConversationFolders = async (
  client: ConversationReader,
  conversationId: string,
): Promise<WebsiteChatAnswerSpace[] | null> => {
  const links = await client.commsConversationStream.findMany({
    where: { conversationId, stream: { endpoint: { provider: 'web' } } },
    select: { stream: { select: { endpointId: true } } },
  })
  const endpointIds = [...new Set(links.map((link) => link.stream.endpointId))].sort()
  if (endpointIds.length === 0) return null
  const lists = await Promise.all(endpointIds.map((endpointId) => loadWebsiteChatAnswerSpaces(client, endpointId)))
  return lists.reduce((kept, list) => kept.filter((space) => list.some((other) => other.id === space.id)))
}

/**
 * The folders fencing a website visitor's wake, or null for every other run:
 * a run is one when a customer's message woke it (`clients.reply`) in a
 * conversation a website visitor wrote in. Empty means no folder at all.
 */
export const loadWebsiteChatRunAnswerSpaceIds = async (
  client: ConversationReader,
  input: { conversationId: string | null; clientsReply: boolean },
): Promise<readonly string[] | null> => {
  if (!input.clientsReply || !input.conversationId) return null
  const folders = await loadWebsiteChatConversationFolders(client, input.conversationId)
  return folders?.map((folder) => folder.id) ?? null
}
