import type { PrismaClient } from '@prisma/client'
import {
  AgentCardSpecSchema,
  BrowserSignInCardRecordSchema,
  PreparedCardActionsSchema,
  PreparedCardExecutionSchema,
} from '@nessie/schemas'
import { buildAgentCardStateNote, isAgentCardChatAnswer, type AgentCardValue } from '@nessie/team-admin'

import { secureEntryNotes } from './browser-cloud/secure-entry-note.js'

/**
 * Cards in the model's context.
 *
 * A card's *state* lives on its row, not in the message text, so a resolved
 * card would otherwise read to a later run exactly as it did when it was
 * posted — the agent would keep asking a question somebody already answered.
 * This renders the live state as one line joined beside the message content,
 * precisely where the attachment inventory line goes (`message-attachments.ts`),
 * and is computed at render time so nothing ever has to rewrite a message.
 */
export const loadMessageCardNotes = async (
  prisma: Pick<PrismaClient, 'agentCard'>,
  organizationId: string,
  messageIds: string[],
): Promise<Map<string, string>> => {
  if (messageIds.length === 0) return new Map()

  const cards = await prisma.agentCard.findMany({
    select: {
      expiresAt: true,
      messageId: true,
      preparedActions: true,
      preparedExecution: true,
      resolutionOwnAnswers: true,
      resolutionValues: true,
      resolvedActionKey: true,
      resolvedAt: true,
      resolvedBy: { select: { displayName: true } },
      respondentUserIds: true,
      responseMessageId: true,
      secretOutcomes: true,
      browserLogin: true,
      spec: true,
      status: true,
    },
    where: { messageId: { in: messageIds }, organizationId },
  })
  if (cards.length === 0) return new Map()

  // One lookup for every name any of these cards is waiting on, rather than a
  // query per card.
  const waitingUserIds = [
    ...new Set(cards.flatMap((card) => (card.status === 'open' ? card.respondentUserIds : []))),
  ]
  const names = new Map<string, string>()
  if (waitingUserIds.length > 0) {
    const users = await (prisma as unknown as PrismaClient).user.findMany({
      select: { displayName: true, id: true },
      where: { id: { in: waitingUserIds } },
    })
    for (const user of users) names.set(user.id, user.displayName)
  }

  const notes = new Map<string, string>()
  for (const card of cards) {
    const spec = AgentCardSpecSchema.safeParse(card.spec)
    // A spec that no longer parses (an older schema version, say) is skipped
    // rather than guessed at: a wrong note is worse than none.
    if (!spec.success) continue

    const values = (card.resolutionValues ?? {}) as Record<string, AgentCardValue>
    const prepared = PreparedCardActionsSchema.safeParse(card.preparedActions)
    const execution = PreparedCardExecutionSchema.safeParse(card.preparedExecution)
    const secretOutcomes = (card.secretOutcomes ?? {}) as Record<string, unknown>
    notes.set(
      card.messageId,
      buildAgentCardStateNote({
        // Answered or closed by the person's own chat message: the note says
        // which, so a closed secret card never reads as a secret given.
        answeredInChat: isAgentCardChatAnswer(card),
        expiresAt: card.expiresAt,
        ownAnswers: (card.resolutionOwnAnswers ?? {}) as Record<string, string>,
        resolutionValues: values,
        resolvedActionKey: card.resolvedActionKey,
        resolvedAtLabel: card.resolvedAt?.toISOString() ?? null,
        resolvedByName: card.resolvedBy?.displayName ?? null,
        secretKeys: Object.keys(secretOutcomes),
        secretNotes: secureEntryNotes(secretOutcomes),
        spec: spec.data,
        status: card.status,
        waitingForNames: card.respondentUserIds.map(
          (userId) => names.get(userId) ?? 'someone in this conversation',
        ),
        ...(prepared.success
          ? { preparedTools: Object.fromEntries(Object.entries(prepared.data).map(([key, call]) => [key, call.tool])) }
          : {}),
        ...(execution.success ? { preparedOutcome: execution.data.outcome ?? 'running' } : {}),
      }) + (() => {
        const signIn = BrowserSignInCardRecordSchema.safeParse(card.browserLogin)
        return card.status === 'resolved' && signIn.success && signIn.data.sites?.length
          ? `\nBrowser tabs handed back: ${signIn.data.sites.map((site) => site.label).join(', ')}.` : ''
      })(),
    )
  }
  return notes
}
