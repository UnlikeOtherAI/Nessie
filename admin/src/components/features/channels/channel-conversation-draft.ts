import {
  AgentMentionSchema,
  RunCreditBudgetIntentSchema,
  detectSecrets,
  type AgentMention,
  type RunCreditBudgetIntent,
} from '@nessie/schemas'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { draftKey } from '../../../hooks/useDraft'
import type { StagedAttachment } from './useComposerAttachments'
import type { MentionRange } from '../../../lib/markdown-editor'
import { reviveDraftMentions } from './composer-mention-draft'

export type ChannelConversationDraft = {
  mentionRanges?: MentionRange[]
  attachments: StagedAttachment[]
  recipients: Recipient[]
  text: string
  sendAttempt?: {
    agentMentions: AgentMention[]
    channelMentionUserIds?: string[]
    attachmentIds: string[]
    channelId?: string
    clientMessageId: string
    content: string
    creditBudgetIntent?: RunCreditBudgetIntent
    creditBudgetIntentInvalid?: true
    recipients: Recipient[]
    threadId?: string
  }
}

export const emptyChannelConversationDraft: ChannelConversationDraft = {
  attachments: [],
  recipients: [],
  text: '',
}

export const channelConversationDraftKey = () => draftKey('new-channel-conversation', 'compose')

export const newChannelConversationMessageId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`

export const channelConversationDraftIsEmpty = (draft: ChannelConversationDraft): boolean =>
  (draft.text.trim().length === 0 && draft.recipients.length === 0 && draft.attachments.length === 0)
  || detectSecrets(draft.text).length > 0

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const reviveRecipients = (value: unknown): Recipient[] =>
  Array.isArray(value)
    ? value.flatMap((entry): Recipient[] => {
      if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.length === 0) return []
      return entry.kind === 'agent' || entry.kind === 'user'
        ? [{ id: entry.id, kind: entry.kind }]
        : []
    })
    : []

const reviveAttachments = (value: unknown): StagedAttachment[] =>
  Array.isArray(value)
    ? value.flatMap((entry): StagedAttachment[] => {
      if (!isRecord(entry)) return []
      if (
        typeof entry.attachmentId !== 'string'
        || typeof entry.clientId !== 'string'
        || typeof entry.filename !== 'string'
        || typeof entry.sizeBytes !== 'number'
      ) return []
      return [{
        attachmentId: entry.attachmentId,
        clientId: entry.clientId,
        filename: entry.filename,
        pct: 100,
        sizeBytes: entry.sizeBytes,
        status: 'done',
      }]
    })
    : []

export const reviveChannelConversationDraft = (stored: unknown): ChannelConversationDraft | null => {
  if (!isRecord(stored)) return null
  const text = typeof stored.text === 'string' ? stored.text : ''
  const recipients = reviveRecipients(stored.recipients)
  const attachments = reviveAttachments(stored.attachments)
  const rawAttempt = isRecord(stored.sendAttempt) ? stored.sendAttempt : null
  const creditBudgetIntent = rawAttempt?.creditBudgetIntent === undefined
    ? undefined
    : RunCreditBudgetIntentSchema.safeParse(rawAttempt.creditBudgetIntent)
  const attemptRecipients = rawAttempt ? reviveRecipients(rawAttempt.recipients) : []
  const attemptAttachments = rawAttempt && Array.isArray(rawAttempt.attachmentIds)
    ? rawAttempt.attachmentIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : []
  const sendAttempt = rawAttempt
    && typeof rawAttempt.clientMessageId === 'string'
    && rawAttempt.clientMessageId.length > 0
    && typeof rawAttempt.content === 'string'
    && Array.isArray(rawAttempt.agentMentions)
    && rawAttempt.agentMentions.every((mention) => AgentMentionSchema.safeParse(mention).success)
    && attemptRecipients.length > 0
    ? {
      agentMentions: rawAttempt.agentMentions as AgentMention[],
      ...(rawAttempt.channelMentionUserIds !== undefined ? {
        channelMentionUserIds: Array.isArray(rawAttempt.channelMentionUserIds)
          ? rawAttempt.channelMentionUserIds.filter((id): id is string =>
            attemptRecipients.some(recipient => recipient.kind === 'user' && recipient.id === id))
          : [],
      } : {}),
      attachmentIds: attemptAttachments,
      ...(typeof rawAttempt.channelId === 'string' ? { channelId: rawAttempt.channelId } : {}),
      clientMessageId: rawAttempt.clientMessageId,
      content: rawAttempt.content,
      ...(creditBudgetIntent?.success ? { creditBudgetIntent: creditBudgetIntent.data } : {}),
      ...(rawAttempt.creditBudgetIntentInvalid === true
        || (rawAttempt.creditBudgetIntent !== undefined && !creditBudgetIntent?.success)
        ? { creditBudgetIntentInvalid: true as const } : {}),
      recipients: attemptRecipients,
      ...(typeof rawAttempt.threadId === 'string' ? { threadId: rawAttempt.threadId } : {}),
    }
    : undefined
  return text.length === 0 && recipients.length === 0 && attachments.length === 0 && !sendAttempt
    ? null
    : { attachments, recipients, text, ...reviveDraftMentions(text, stored.mentionRanges),
      ...(sendAttempt ? { sendAttempt } : {}) }
}
