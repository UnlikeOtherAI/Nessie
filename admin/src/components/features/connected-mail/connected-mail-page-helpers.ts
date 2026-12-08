import type {
  ConnectedMailSource,
  ConnectedMailThreadSummary,
} from '@nessie/schemas'
import type { MailAddress } from '../../../facades/mail/hooks'
import { reviveMailComposeDraft, type MailComposeDraft } from './mail-compose-draft'
import type { MailboxThreadSummary } from '../mailbox/MailboxWorkspace'

export const MAIL_FILTERS = ['all', 'unread', 'flagged', 'files'] as const

export type StructuredSearchState = {
  from: string
  open: boolean
  since: string
  subject: string
  to: string
}

export const EMPTY_STRUCTURED_SEARCH: StructuredSearchState = {
  from: '',
  open: false,
  since: '',
  subject: '',
  to: '',
}

export const sourceOf = (value: string | undefined): ConnectedMailSource | null =>
  value === 'gmail' || value === 'mailbox' || value === 'microsoft' ? value : null

export const asMailboxThread = (
  thread: ConnectedMailThreadSummary,
  showAccountBadge = false,
): MailboxThreadSummary => ({
  ...(showAccountBadge && thread.accountRef
    ? { accountBadge: thread.accountRef.label || thread.accountRef.address, accountScope: thread.accountRef.scope }
    : {}),
  awaitingApproval: false,
  flagged: thread.flagged,
  forwarded: thread.forwarded,
  hasAttachments: thread.hasAttachments,
  hasBounce: false,
  id: thread.id,
  lastMessageAt: thread.receivedAt ?? new Date(0).toISOString(),
  messageCount: thread.messageCount,
  participants: thread.from ? [thread.from] : [],
  replied: thread.replied,
  snippet: thread.snippet,
  subject: thread.subject,
  unread: thread.unread,
})

export const accountAddress = (
  source: ConnectedMailSource | null,
  accountId: string | undefined,
): MailAddress | null =>
  source && accountId ? { accountId, source } : null

export const isUuid = (value: string | null): value is string => Boolean(
  value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value),
)

type AgentCardComposeState = {
  agentCardFormValues?: unknown
  agentCardId?: unknown
}

export const readAgentCardComposeState = (
  state: unknown,
): { composeId?: string; initialDraft?: MailComposeDraft } => {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {}
  const candidate = state as AgentCardComposeState
  const values = candidate.agentCardFormValues
  const draftFields = values && typeof values === 'object' && !Array.isArray(values)
    ? Object.fromEntries(['bcc', 'body', 'cc', 'subject', 'to'].map((key) => [
      key,
      typeof (values as Record<string, unknown>)[key] === 'string'
        ? (values as Record<string, unknown>)[key]
        : '',
    ]))
    : null
  const initialDraft = reviveMailComposeDraft(draftFields)
  const composeId = typeof candidate.agentCardId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(candidate.agentCardId)
    ? candidate.agentCardId
    : undefined
  return initialDraft ? { composeId, initialDraft } : {}
}
