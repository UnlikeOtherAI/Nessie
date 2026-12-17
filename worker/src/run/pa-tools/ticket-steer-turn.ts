import { isPersonAuthoredMessageMetadata } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { OwnChatTurn } from './own-chat-turn.js'

/**
 * The one message a person typed that their own chat turn answers, as the
 * ticket steer writer needs it (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → D2 "Answering"; `ticket-steer-forward.ts`). Whose turn it is was decided
 * by `personsOwnChatTurn`, the rule the move tool reads too; this adds the
 * steer's own conditions on top.
 *
 * One message: the turn's own, every message a drain or batch folded into any
 * run of the lineage, every chat message steered into one, and every thought
 * steer one of them took (`taken_at`). Any second one means the person wrote
 * again, and which words they meant cannot be told.
 *
 * One anchor: the exchange the run answers is the anchor it resolved in
 * memory at setup (`RunContext.replyRootMessageId`), the one the run's facts
 * read too. Storing it is best effort (`persistResolvedReplyAnchor`), so the
 * stored anchor only confirms it: when one is stored and differs, which
 * exchange the turn answers cannot be told.
 *
 * Read as the run read it: the model judged the words the run read when it
 * set up its prompt, so a message edited after that is refused, whatever it
 * reads now. No moment of the history read is recorded; the run's
 * `started_at`, stamped by its claim (`claimRunExecution`) before setup
 * assembles the prompt, stands for it. An edit before then was read.
 */

export type OwnTypedTurn =
  | { kind: 'own'; content: string; attachments: number; rootMessageId: string | null; runAnchor: string | null }
  /** Their turn, but they wrote more than one message in it. */
  | { kind: 'wrote_again' }
  /** Their one message carries a restricted source of its own. */
  | { kind: 'restricted' }
  /** The message is no longer the person's own composer message as it reads now. */
  | { kind: 'not_own' }
  /** The run's anchor and the stored one disagree. */
  | { kind: 'other_exchange' }
  /** The message was edited after this run read it, so the model judged other words. */
  | { kind: 'changed_meanwhile' }

/**
 * Whether a message was edited after the run read it. A run that never
 * started read nothing yet, so any edit is after.
 */
export const editedSinceRunRead = (editedAt: Date | null, runStartedAt: Date | null): boolean =>
  editedAt !== null && (runStartedAt === null || editedAt > runStartedAt)

/** When this run read the conversation: its claim's `started_at` (see above). */
export const runReadAt = async (context: BuiltinToolRuntimeContext): Promise<Date | null> =>
  (await context.prisma.run.findUnique({ where: { id: context.run.id }, select: { startedAt: true } }))
    ?.startedAt ?? null

/** The one message the person typed that this turn answers, if the turn is theirs alone. */
export const personsOwnTypedTurn = async (
  context: BuiltinToolRuntimeContext,
  userId: string,
  turn: Extract<OwnChatTurn, { kind: 'own' }>,
): Promise<OwnTypedTurn> => {
  const { prisma, run: job } = context
  if (turn.messageIds.length !== 1 || turn.thoughtsTaken > 0) return { kind: 'wrote_again' }
  const runAnchor = context.runContext?.replyRootMessageId ?? null
  if (turn.storedAnchor !== null && turn.storedAnchor !== runAnchor) return { kind: 'other_exchange' }

  const message = await prisma.message.findFirst({
    where: { id: job.messageId, threadId: job.threadId, role: 'user', userId, deletedAt: null },
    select: { content: true, metadata: true, rootMessageId: true, editedAt: true,
      _count: { select: { basisScopes: true, disclosureSources: true } } },
  })
  if (!message || !isPersonAuthoredMessageMetadata(message.metadata)) return { kind: 'not_own' }
  if (message._count.basisScopes > 0 || message._count.disclosureSources > 0) return { kind: 'restricted' }
  if (editedSinceRunRead(message.editedAt, await runReadAt(context))) return { kind: 'changed_meanwhile' }
  // `Attachment.messageId` is an app-enforced pointer, not a relation.
  const attachments = await prisma.attachment.count({ where: { messageId: job.messageId } })
  return { kind: 'own', content: message.content.trim(), attachments, rootMessageId: message.rootMessageId,
    runAnchor }
}
