import {
  type AgentCardPresenter,
  type ConnectedMailAccountRecord,
  type ConnectedMailSource,
  type ConnectedMailThreadSummary,
  reviewUrlForMailPresentation,
} from '@nessie/schemas'
import type { MailAddress } from '../../../facades/mail/hooks'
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

// A saved provider draft or a claimed card already owns its reply reference.
export const mailComposeOriginal = (params: URLSearchParams) => {
  if (params.get('draftId') || params.get('agentCard') || params.get('compose')) return undefined
  const threadId = params.get('threadId') ?? undefined
  const mode = params.get('mode')
  const forward = params.has('forward') || mode === 'forward'
  const messageId = params.get('forward') ?? params.get('reply')
  if (!forward && messageId === null && mode !== 'reply' && mode !== 'reply_all'
    && (!threadId || mode === 'new')) return undefined
  return { forward, messageId: messageId ?? 'latest', threadId }
}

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
  lastMessageAt: thread.receivedAt ?? null,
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

/**
 * Where New email writes from: the mailbox being looked at when it may write,
 * and on All Inboxes otherwise the first one that may. Reply and forward keep
 * the conversation's own mailbox, so they do not ask this.
 */
export const newMailAddress = ({ accounts, isAllInboxes, open }: {
  accounts: readonly ConnectedMailAccountRecord[]
  isAllInboxes: boolean
  open: MailAddress | null
}): MailAddress | null => {
  if (open && accounts.some((item) =>
    item.source === open.source && item.id === open.accountId && item.canCompose)) return open
  if (!isAllInboxes) return null
  const next = accounts.find((item) => item.canCompose && item.status === 'active')
    ?? accounts.find((item) => item.canCompose)
  return next ? { accountId: next.id, source: next.source } : null
}

/** What the read/unread key does to ticked rows, as in the apps: all read goes unread, anything else goes read. */
export const unreadToggle = (rows: readonly { unread: boolean }[]): 'mark_read' | 'mark_unread' =>
  rows.some((row) => row.unread) ? 'mark_read' : 'mark_unread'

export const isUuid = (value: string | null): value is string => Boolean(
  value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value),
)

// Match the actual Edit link. INBOX is a default for mailbox reads, never an
// extra query parameter on a card whose author did not specify a folder.
export const resolveMailCardEdit = (
  card: AgentCardPresenter | null | undefined,
  cardId: string | undefined,
  address: MailAddress | null,
  threadId: string | undefined,
) => {
  const reference = card?.mailCompose
  if (!card || card.cardId !== cardId || !reference || card.resolution?.actionKey !== 'edit'
    || !address || reference.source !== address.source || reference.accountId !== address.accountId
    || reference.folder !== address.folder || reference.threadId !== threadId) return undefined
  const destination = reviewUrlForMailPresentation({ ...address, mode: 'compose', threadId })
  if (card.actions.find(action => action.key === 'edit')?.href !== destination) return undefined

  // The server omits cleared fields. Never restore their card defaults.
  const values = card.resolution.values
  const field = (key: string) => {
    const value = values[key]
    return typeof value === 'string' ? value : ''
  }
  return {
    reference,
    draft: { bcc: field('bcc'), body: field('body'), cc: field('cc'), subject: field('subject'), to: field('to') },
  }
}
