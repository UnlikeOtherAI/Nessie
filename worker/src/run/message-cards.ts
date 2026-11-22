import type { WorkerPersonReader } from './person-displays.js'
import type { PrismaClient } from '@prisma/client'
import {
  AgentCardSpecSchema, type AgentCardSpec,
  BrowserSignInCardRecordSchema,
  PreparedCardActionsSchema,
  PreparedCardExecutionSchema,
} from '@nessie/schemas'
import { buildAgentCardStateNote, isAgentCardChatAnswer, renderAgentCardPlainText, type AgentCardValue } from '@nessie/team-admin'

import { secureEntryNotes } from './browser-cloud/secure-entry-note.js'

/** Only the generated assistant text twin can be replaced. A changed or legacy
 * message can contain additional words and stays readable in full. The live
 * state note alongside this content carries the title, decision and outcome.
 */
const settledCardHistoryContent = (
  card: { messageId: string; status: string },
  spec: AgentCardSpec,
  original: string,
): string | null => {
  if (card.status === 'open' || original !== renderAgentCardPlainText(spec)) return null
  const content = [
    spec.service?.label, spec.subtitle,
    `message_history cardRef=${card.messageId}`,
  ].filter(Boolean).join(' · ')
  return content.length < original.length ? content : null
}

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
export const loadMessageCards = async (
  prisma: Pick<PrismaClient, 'agentCard'>,
  organizationId: string,
  messageIds: string[],
  readPeople?: WorkerPersonReader,
  assistantText?: ReadonlyMap<string, string>,
): Promise<Map<string, { note: string; compactContent: string | null }>> => {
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
      resolvedByUserId: true,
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
  const personIds = [...new Set(cards.flatMap(card => [
    ...(card.status === 'open' ? card.respondentUserIds : []),
    ...(card.resolvedByUserId ? [card.resolvedByUserId] : []),
  ]))]
  const names = readPeople ? await readPeople(personIds) : new Map<string, string | null>()

  const notes = new Map<string, { note: string; compactContent: string | null }>()
  for (const card of cards) {
    const spec = AgentCardSpecSchema.safeParse(card.spec)
    // A spec that no longer parses (an older schema version, say) is skipped
    // rather than guessed at: a wrong note is worse than none.
    if (!spec.success) continue

    const submitted = (card.resolutionValues ?? {}) as Record<string, AgentCardValue>
    const values: Record<string, AgentCardValue> = {}
    for (const block of spec.data.blocks) {
      if ((block.type === 'input' || block.type === 'choice') && Object.hasOwn(submitted, block.key)) {
        values[block.key] = submitted[block.key]!
      }
    }
    const prepared = PreparedCardActionsSchema.safeParse(card.preparedActions)
    const execution = PreparedCardExecutionSchema.safeParse(card.preparedExecution)
    const secretOutcomes = (card.secretOutcomes ?? {}) as Record<string, unknown>
    const original = assistantText?.get(card.messageId)
    const compactContent = original === undefined ? null : settledCardHistoryContent(card, spec.data, original)
    const signIn = BrowserSignInCardRecordSchema.safeParse(card.browserLogin)
    const tabs = card.status === 'resolved' && signIn.success && signIn.data.sites?.length
      ? `\nBrowser tabs handed back: ${signIn.data.sites.map(site => site.label).join(', ')}.` : ''
    const note = buildAgentCardStateNote({
      // Answered or closed by the person's own chat message: the note says
      // which, so a closed secret card never reads as a secret given.
      answeredInChat: isAgentCardChatAnswer(card),
      expiresAt: card.expiresAt,
      ownAnswers: (card.resolutionOwnAnswers ?? {}) as Record<string, string>,
      resolutionValues: values,
      resolvedActionKey: card.resolvedActionKey,
      resolvedAtLabel: card.resolvedAt?.toISOString() ?? null,
      resolvedByName: card.resolvedByUserId ? names.get(card.resolvedByUserId) ?? null : null,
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
    }) + tabs
    notes.set(card.messageId, { note, compactContent })
  }
  return notes
}
