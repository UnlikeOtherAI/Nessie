import { isJsonRecord } from '@nessie/runtime'
import { isPersonAuthoredMessageMetadata } from '@nessie/schemas'

import { wordsDigest } from '../execute/trigger-words.js'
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
 * The words the model judged: the message must read now as the run's
 * transcript holds it, told by the digest of those words the run carries
 * (`RunContext.triggerContentDigest`, `execute/trigger-words.ts`) — taken
 * when setup read the conversation, and on a resume the one the checkpoint
 * sealed with the transcript it continues. Words, never times: an edit before
 * the run read the message was read, any other change of words was not. A run
 * that holds no digest cannot tell which words it holds (nobody need have
 * edited anything), so it refuses for that reason, never as a change.
 *
 * Nothing restricted: a message with a basis scope or a private source of its
 * own never goes, and neither does one made by sharing an email
 * (`mailSurfaceDoorway`), whoever sent it. It can hold an excerpt of a personal
 * mailbox, which the person's own DM takes without the confirmation a shared
 * room asks for. The key alone refuses, so a malformed one does too.
 *
 * Words to pass on: a message with no words (attachments alone, or blank
 * after an edit) has nothing to pass, since attachments never go; it is
 * refused as that, once the words have been compared.
 */

export type OwnTypedTurn =
  | { kind: 'own'; content: string; attachments: number; rootMessageId: string | null; runAnchor: string | null }
  /** Their turn, but they wrote more than one message in it. */
  | { kind: 'wrote_again' }
  /** Their one message carries a restricted source of its own, or shares an email. */
  | { kind: 'restricted' }
  /** The message is no longer the person's own composer message as it reads now. */
  | { kind: 'not_own' }
  /** The run's anchor and the stored one disagree. */
  | { kind: 'other_exchange' }
  /** The message no longer reads as the run's transcript holds it, so the model judged other words. */
  | { kind: 'changed_meanwhile' }
  /** The run holds no record of the words it read, so whether the message still reads so cannot be told. */
  | { kind: 'read_unknown' }
  /** The message reads as the run read it, but holds no words; attachments are never passed on. */
  | { kind: 'no_words' }

/** How `content` compares with the trigger's words as this run's transcript holds them. */
export const againstRunRead = (
  context: BuiltinToolRuntimeContext,
  content: string,
): 'same' | 'changed_meanwhile' | 'read_unknown' => {
  const read = context.runContext?.triggerContentDigest
  if (!read) return 'read_unknown'
  return wordsDigest(content) === read ? 'same' : 'changed_meanwhile'
}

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
    select: { content: true, metadata: true, rootMessageId: true,
      _count: { select: { basisScopes: true, disclosureSources: true } } },
  })
  if (!message || !isPersonAuthoredMessageMetadata(message.metadata)) return { kind: 'not_own' }
  const sharesEmail = isJsonRecord(message.metadata) && 'mailSurfaceDoorway' in message.metadata
  if (sharesEmail || message._count.basisScopes > 0 || message._count.disclosureSources > 0) {
    return { kind: 'restricted' }
  }
  const read = againstRunRead(context, message.content)
  if (read !== 'same') return { kind: read }
  // Asked only after the words are compared, so a change or an unknown read is reported as that.
  if (message.content.trim() === '') return { kind: 'no_words' }
  // `Attachment.messageId` is an app-enforced pointer, not a relation.
  const attachments = await prisma.attachment.count({ where: { messageId: job.messageId } })
  return { kind: 'own', content: message.content.trim(), attachments, rootMessageId: message.rootMessageId,
    runAnchor }
}
