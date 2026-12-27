import {
  AgentMentionSchema,
  CHAT_MESSAGE_MAX_CHARS,
  RunCreditBudgetIntentSchema,
  WireframeAuthoringContextSchema,
  detectSecrets,
  type AgentMention,
  type RunCreditBudgetIntent,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { z } from 'zod'

import { draftKey } from '../../../hooks/useDraft'
import type { SendMessageThreadExtras } from '../../../facades/messages/hooks'
import { MessageNotSentError } from './composer-delivery'
import { reviveDraftMentions } from './composer-mention-draft'
import type { MentionRange } from '../../../lib/markdown-editor'
import type { StagedAttachment } from './useComposerAttachments'

/**
 * The unsent state of one composer: the text plus the *metadata* of files
 * already uploaded for it. Bytes are never stored — a finished upload already
 * lives server-side behind its `attachmentId`, which is the only thing a
 * restored draft needs to attach it to the eventual send.
 */
export type ComposerDraft = {
  mentionRanges?: MentionRange[]
  attachments: StagedAttachment[]
  /** Opt in for this reply only. A retry always uses its original destination. */
  alsoSendToChannel?: boolean
  /** Exact non-text options for an unresolved message send. Text and upload
   * metadata remain in their existing draft fields. */
  sendAttempt?: {
    agentMentions: AgentMention[]
    clientMessageId: string
    content?: string
    /** The file contains a separate paste, so the editor's text is still unsent. */
    preserveDraftText?: true
    creditBudgetIntent?: RunCreditBudgetIntent
    creditBudgetIntentInvalid?: true
    explicitGoalIntent?: true
    sourcePosted?: true
    directCopies?: Array<{ userId: string; clientMessageId: string }>
    extras: SendMessageThreadExtras
    requiresConfirmation?: true
    /** ISO timestamp when this send attempt was first dispatched. */
    startedAt?: string
    /**
     * The conversation a first message opened for this attempt
     * (`ComposerDelivery.rememberThread`), so a retry says it there instead of
     * opening a second one.
     */
    threadId?: string
  }
  text: string
}

export const emptyComposerDraft: ComposerDraft = { attachments: [], text: '' }

export const replyBroadcastChecked = (draft: ComposerDraft): boolean =>
  draft.sendAttempt ? draft.sendAttempt.extras.alsoSendToChannel === true : draft.alsoSendToChannel === true

/** `draft:composer:<channelId>` — one draft per channel, never per screen. */
export const channelComposerDraftKey = (channelId: string | null | undefined) =>
  draftKey('composer', channelId)

/** The agent panel addresses one recipient in one conversation. A room draft
 * (or a pending send to another agent) must never populate that editor. */
export const agentPanelDraftKey = (threadId: string | null, agentId: string | undefined) =>
  draftKey('agent-panel', threadId && agentId ? `${threadId}:${agentId}` : null)

/** A panel names a recipient even when the message consists solely of a file. */
export const addressedMentions = (mentions: AgentMention[], agentId?: AgentMention['agentId']): AgentMention[] =>
  !agentId || mentions.some(item => item.agentId === agentId && !item.principalUserId)
    ? mentions : [{ type: 'agent', agentId }, ...mentions]

/** The name is for display. Never move existing @ tags or take space from the writer. */
export const agentPanelContent = (text: string, name?: string): string => {
  if (!name || !text || text.includes('@')) return text
  const labelled = `@${name} ${text}`
  return labelled.length <= CHAT_MESSAGE_MAX_CHARS ? labelled : text
}

/**
 * `draft:agent-home:<channelId>` — the first message of a conversation with an
 * agent that is not open yet, written on the DM's home. Its own key, so it is
 * never the draft of the DM's General thread.
 */
export const agentHomeComposerDraftKey = (channelId: string | null | undefined) =>
  draftKey('agent-home', channelId)

/** `draft:reply:<rootMessageId>` — a reply thread is its own conversation. */
export const replyComposerDraftKey = (rootMessageId: string | null | undefined) =>
  draftKey('reply', rootMessageId)

/**
 * Nothing to store. A draft carrying a detected credential counts as nothing
 * on purpose: the composer already refuses to send one, and persisting it
 * would put the material on disk in the one place the send path is built to
 * keep it out of. The same predicate also deletes a row a previous keystroke
 * wrote before the secret was complete enough to detect.
 */
export const composerDraftIsEmpty = (draft: ComposerDraft): boolean =>
  (draft.text.trim().length === 0 && draft.attachments.length === 0)
  || detectSecrets(draft.text).length > 0

/**
 * Only a finished upload survives a reload: an entry still uploading belongs to
 * the mount that started it, and a failed one has nothing on the server.
 */
export const storableComposerAttachments = (
  staged: StagedAttachment[],
): StagedAttachment[] =>
  staged.filter((entry) => entry.status === 'done' && Boolean(entry.attachmentId || entry.emailFileFingerprint))

export const composerAttachmentIdsMatch = (
  left: StagedAttachment[],
  right: StagedAttachment[],
): boolean =>
  left.length === right.length
  && left.every((entry, index) => entry.attachmentId === right[index]?.attachmentId
    && entry.emailFileFingerprint === right[index]?.emailFileFingerprint)

/** HTTP refusals are known not to have accepted a message, and neither has a
 * route that never reached a thread; transport and server failures retain the
 * attempt key for an idempotent retry. */
export const isDefinitiveSendRefusal = (error: unknown): boolean =>
  error instanceof MessageNotSentError
  || (error instanceof ApiClientError && error.status >= 400 && error.status < 500)

/** A sign-in or access refusal is actionable even when an earlier send result
 * remains unknown; generic send-failed copy would falsely settle that result. */
export const isSendAccessRefusal = (error: unknown): boolean =>
  error instanceof ApiClientError && (error.status === 401 || error.status === 403)

/** A refusal unlocks the current draft and lets the next edit use a fresh
 * key. An uncertain result leaves the exact attempt intact for safe replay. */
export const settleComposerSendAttempt = (
  draft: ComposerDraft,
  clientMessageId: string,
  error: unknown,
  isRetry = false,
): ComposerDraft => {
  if (
    !isDefinitiveSendRefusal(error)
    || isRetry
    || draft.sendAttempt?.clientMessageId !== clientMessageId
  ) {
    return draft
  }
  const next = { ...draft }
  delete next.sendAttempt
  return next
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Storage is untrusted input: a hand-edited row must not reach the send. */
export const reviveComposerDraft = (stored: unknown): ComposerDraft | null => {
  if (!isRecord(stored)) {
    return null
  }
  const text = typeof stored.text === 'string' ? stored.text : ''
  const rawAttempt = isRecord(stored.sendAttempt) ? stored.sendAttempt : null
  const creditBudgetIntent = rawAttempt?.creditBudgetIntent === undefined
    ? undefined
    : RunCreditBudgetIntentSchema.safeParse(rawAttempt.creditBudgetIntent)
  const rawExtras = rawAttempt && isRecord(rawAttempt.extras) ? rawAttempt.extras : null
  const wireframeContext = WireframeAuthoringContextSchema.safeParse(rawExtras?.wireframeContext)
  const channelMentions = z.array(z.string().uuid()).max(50).safeParse(rawExtras?.channelMentionUserIds)
  const directCopies = z.array(z.object({ userId: z.string().uuid(), clientMessageId: z.string().min(1).max(200) }))
    .max(50).safeParse(rawAttempt?.directCopies)
  const extras: SendMessageThreadExtras | null = rawExtras
    ? {
      ...(rawExtras.channelMentionUserIds !== undefined
        ? { channelMentionUserIds: channelMentions.success ? channelMentions.data : [] } : {}),
      ...(typeof rawExtras.rootMessageId === 'string' ? { rootMessageId: rawExtras.rootMessageId } : {}),
      ...(typeof rawExtras.alsoSendToChannel === 'boolean'
        ? { alsoSendToChannel: rawExtras.alsoSendToChannel } : {}),
      ...(rawExtras.requiresConfirmation === true ? { requiresConfirmation: true } : {}),
      ...(wireframeContext.success ? { wireframeContext: wireframeContext.data } : {}),
      ...(z.string().uuid().safeParse(rawExtras.nativeBrowserClientId).success
        ? { nativeBrowserClientId: rawExtras.nativeBrowserClientId as string } : {}),
      ...(z.string().uuid().safeParse(rawExtras.nativeBrowserInstallationId).success
        ? { nativeBrowserInstallationId: rawExtras.nativeBrowserInstallationId as string } : {}),
      ...(z.string().uuid().safeParse(rawExtras.kelpieDeviceId).success
        ? { kelpieDeviceId: rawExtras.kelpieDeviceId as string } : {}),
    }
    : null
  const sendAttempt = rawAttempt
    && typeof rawAttempt.clientMessageId === 'string'
    && rawAttempt.clientMessageId.length > 0
    && Array.isArray(rawAttempt.agentMentions)
    && rawAttempt.agentMentions.every((mention) => AgentMentionSchema.safeParse(mention).success)
    && extras !== null
    ? {
      agentMentions: rawAttempt.agentMentions as AgentMention[],
      clientMessageId: rawAttempt.clientMessageId,
      ...(directCopies.success && rawAttempt.sourcePosted === true ? { sourcePosted: true as const } : {}),
      ...(directCopies.success ? { directCopies: directCopies.data } : {}),
      ...(typeof rawAttempt.content === 'string' ? { content: rawAttempt.content } : {}),
      ...(rawAttempt.preserveDraftText === true ? { preserveDraftText: true as const } : {}),
      ...(creditBudgetIntent?.success ? { creditBudgetIntent: creditBudgetIntent.data } : {}),
      ...(rawAttempt.creditBudgetIntentInvalid === true
        || (rawAttempt.creditBudgetIntent !== undefined && !creditBudgetIntent?.success)
        ? { creditBudgetIntentInvalid: true as const } : {}),
      extras,
      ...(rawAttempt.requiresConfirmation === true ? { requiresConfirmation: true as const } : {}),
      ...(rawAttempt.explicitGoalIntent === true ? { explicitGoalIntent: true as const } : {}),
      ...(typeof rawAttempt.startedAt === 'string' && !Number.isNaN(Date.parse(rawAttempt.startedAt))
        ? { startedAt: rawAttempt.startedAt } : {}),
      ...(z.string().uuid().safeParse(rawAttempt.threadId).success
        ? { threadId: rawAttempt.threadId as string } : {}),
    }
    : undefined
  const attachments = Array.isArray(stored.attachments)
    ? stored.attachments.flatMap((entry): StagedAttachment[] => {
      if (!isRecord(entry)) {
        return []
      }
      const { attachmentId, clientId, filename, sizeBytes } = entry
      if (
        typeof attachmentId !== 'string'
        || typeof clientId !== 'string'
        || typeof filename !== 'string'
        || typeof sizeBytes !== 'number'
      ) {
        return []
      }
      return [{ attachmentId, clientId, filename, pct: 100, sizeBytes, status: 'done' }]
    })
    : []
  return text.length === 0 && attachments.length === 0 && !sendAttempt
    ? null
    : { attachments, text, ...reviveDraftMentions(text, stored.mentionRanges),
      ...(stored.alsoSendToChannel === true ? { alsoSendToChannel: true } : {}),
      ...(sendAttempt ? { sendAttempt } : {}) }
}
