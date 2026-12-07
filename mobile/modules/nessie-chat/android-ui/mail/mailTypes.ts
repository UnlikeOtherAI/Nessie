import { number, record, records, string as text, type ChatRecord } from '../conversation-model'

export type ConnectedMailSource = 'gmail' | 'mailbox' | 'microsoft'
export type ConnectedMailScope = 'personal' | 'shared'
export type ConnectedMailAccountStatus = 'active' | 'needs_reauthorization' | 'disabled'
export type ConnectedMailSummaryStatus = 'ok' | 'degraded' | 'needs_reauthorization'
export type ConnectedMailThreadFilter = 'all' | 'unread' | 'flagged' | 'files'
export type ConnectedMailFolderRole =
  | 'inbox' | 'flagged' | 'drafts' | 'sent' | 'archive' | 'junk' | 'trash' | 'custom'
export type ConnectedMailOrganiseAction =
  | 'mark_read' | 'mark_unread' | 'flag' | 'unflag' | 'archive' | 'trash' | 'move' | 'labels'

export type ConnectedMailAccountRecord = {
  id: string
  source: ConnectedMailSource
  label: string
  address: string
  scope: ConnectedMailScope
  status: ConnectedMailAccountStatus
  canRead: boolean
  canCompose: boolean
  canSend: boolean
}

export type ConnectedMailAccountSummaryItem = {
  accountId: string
  source: ConnectedMailSource
  unreadCount: number
  draftCount?: number
  status: ConnectedMailSummaryStatus
}

export type ConnectedMailAccountSummaryResponse = {
  totalUnread: number
  accounts: ConnectedMailAccountSummaryItem[]
}

export type ConnectedMailFolder = {
  id: string
  name: string
  role: ConnectedMailFolderRole
  unreadCount: number
  totalCount?: number
  selectable: boolean
}

export type ConnectedMailAccountRef = {
  source: ConnectedMailSource
  accountId: string
  address: string
  label: string
  scope: ConnectedMailScope
}

export type ConnectedMailThreadSummary = {
  id: string
  from: string | null
  subject: string
  snippet: string
  receivedAt: string | null
  unread: boolean
  flagged?: boolean
  replied?: boolean
  forwarded?: boolean
  labelIds?: string[]
  folder?: string
  accountRef?: ConnectedMailAccountRef
  hasAttachments: boolean
  messageCount: number
}

export type ConnectedMailAttachment = {
  index: number
  filename: string
  contentType: string
  sizeBytes: number
  partId?: string
  contentId?: string
  inline?: boolean
  downloadPath?: string
}

export type ConnectedMailCalendarInvite = {
  uid: string
  summary: string
  startsAt: string
  endsAt?: string
  location?: string
  organizer?: string
  status?: 'needs_action' | 'accepted' | 'tentative' | 'declined'
}

export type ConnectedMailDeliveryReport = {
  action: string | null
  diagnostic: string | null
  finalRecipient: string | null
  originalMessageId: string | null
  status: string | null
}

export type ConnectedMailMessage = {
  id: string
  messageId: string | null
  threadId: string
  from: string | null
  to: string[]
  cc: string[]
  replyTo?: string | null
  subject: string
  receivedAt: string | null
  arrivedAt?: string | null
  body: string
  bodyFormat: 'text' | 'html'
  blockedRemoteContent: boolean
  automated?: boolean
  providerSent?: boolean
  deliveryReport?: ConnectedMailDeliveryReport
  attachments: ConnectedMailAttachment[]
  downloadZipPath?: string
  calendarInvite?: ConnectedMailCalendarInvite
  inReplyTo: string | null
  references?: string[]
}

export type ConnectedMailConversation = {
  id: string
  messages: ConnectedMailMessage[]
  earlierMessagesMayExist: boolean
}

export type ConnectedMailForwardedAttachment = {
  source: ConnectedMailSource
  accountId: string
  threadId: string
  messageId: string
  attachmentIndex: number
  folder?: string
  filename?: string
  sizeBytes?: number
}

export type ChannelsInboxUnreadChannel = {
  channelId: string
  threadId?: string
  label: string
  preview: string
  unreadCount: number
  lastMessageAt: string
  href: string
}

export type ChannelsInboxUnreadProject = {
  projectId: string
  name: string
  icon: string | null
  pictureUrl: string | null
  unreadCount: number
  channels: ChannelsInboxUnreadChannel[]
}

export type ChannelsInboxUnreadResponse = {
  projects: ChannelsInboxUnreadProject[]
  direct: ChannelsInboxUnreadChannel[]
  shared: ChannelsInboxUnreadChannel[]
  projectsUnreadTotal: number
  directUnreadTotal: number
  sharedUnreadTotal: number
  threadsUnreadTotal: number
}

export type MailSearchFilters = {
  query: string
  from: string
  to: string
  subject: string
  since: string
}

export const EMPTY_MAIL_SEARCH: MailSearchFilters = {
  query: '', from: '', to: '', subject: '', since: '',
}

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward'

export type UploadedComposeFile = {
  id: string
  filename: string
  mimeType?: string
  sizeBytes?: number
}

export type SelectedNessieDocument = {
  id: string
  spaceId: string
  title: string
}

export type ComposeDraftSnapshot = {
  mode: ComposeMode
  source?: ConnectedMailSource
  accountId?: string
  folder?: string
  providerThreadId?: string
  inReplyTo?: string
  draftId?: string
  expectedFingerprint?: string
  idempotencyKey: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  includeSignature: boolean
  attachments: UploadedComposeFile[]
  documents: SelectedNessieDocument[]
  forwardedAttachments: ConnectedMailForwardedAttachment[]
}

export type HeldSendState = {
  actionId: string
  source: ConnectedMailSource
  accountId: string
  sendAfterMs: number
  snapshot: ComposeDraftSnapshot
}

const bareEmailRe = new RegExp(
  "^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$",
  'i',
)

export const isMailSource = (value: string): value is ConnectedMailSource =>
  value === 'gmail' || value === 'mailbox' || value === 'microsoft'

export const isValidEmailRecipient = (value: string): boolean => {
  const trimmed = value.trim()
  return trimmed.length >= 3 && trimmed.length <= 320 && !/[\r\n]/.test(trimmed) && bareEmailRe.test(trimmed)
}

export function splitMailSender(participant: string): { address: string | null; name: string } {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]*)>\s*$/u.exec(participant)
  const name = match?.[1]?.trim()
  const address = match?.[2]?.trim()
  if (name && address) return { address, name }
  return { address: null, name: address || participant.trim() }
}

export function extractEmailAddress(participant: string): string {
  const split = splitMailSender(participant)
  const candidate = (split.address || split.name).trim().toLowerCase()
  return isValidEmailRecipient(candidate) ? candidate : ''
}

export function parseSearchTokens(rawQuery: string, existing: MailSearchFilters): MailSearchFilters {
  const rest: string[] = []
  let from = existing.from.trim()
  let to = existing.to.trim()
  let subject = existing.subject.trim()
  let since = existing.since.trim()
  const parts = rawQuery.trim().split(/\s+/).filter(Boolean)
  for (const part of parts) {
    const idx = part.indexOf(':')
    if (idx <= 0) {
      rest.push(part)
      continue
    }
    const key = part.slice(0, idx).toLowerCase()
    const val = part.slice(idx + 1).trim()
    if (!val) continue
    if (key === 'from' && !from) from = val
    else if (key === 'to' && !to) to = val
    else if (key === 'subject' && !subject) subject = val
    else if (key === 'since' && !since) since = val
    else rest.push(part)
  }
  return { query: rest.join(' '), from, to, subject, since }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatMailTimestamp(iso: string | null | undefined, language?: string): string {
  if (!iso) return ''
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return ''
  const date = new Date(parsed)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const locale = language || undefined
  try {
    if (sameDay) {
      return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(date)
    }
    const diffDays = Math.floor((now.getTime() - parsed) / 86_400_000)
    if (diffDays >= 0 && diffDays < 7) {
      return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)
    }
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

export function fallbackUuidV4(): string {
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function isSharedConfirmationError(error: unknown): boolean {
  const rec = record(error)
  const code = text(rec.code)
  const msg = error instanceof Error ? error.message : text(rec.message)
  return code === 'HTTP_409' || msg.includes('Confirm ') || msg.includes('CONFIRM_SHARED_')
}

export function parseMailAccounts(value: unknown): ConnectedMailAccountRecord[] {
  return records(value).flatMap(item => {
    const id = text(item.id)
    const source = text(item.source)
    if (!id || !isMailSource(source)) return []
    const scope = text(item.scope) === 'personal' ? 'personal' : 'shared'
    const statusRaw = text(item.status)
    const status: ConnectedMailAccountStatus = statusRaw === 'needs_reauthorization' || statusRaw === 'disabled'
      ? statusRaw : 'active'
    return [{
      id, source,
      label: text(item.label) || text(item.address),
      address: text(item.address),
      scope, status,
      canRead: item.canRead !== false,
      canCompose: item.canCompose !== false,
      canSend: item.canSend === true,
    }]
  })
}

export function parseMailSummary(value: unknown): ConnectedMailAccountSummaryResponse {
  const payload = record(value)
  const accounts = records(payload.accounts).flatMap(item => {
    const accountId = text(item.accountId)
    const source = text(item.source)
    if (!accountId || !isMailSource(source)) return []
    const rawStatus = text(item.status)
    const status: ConnectedMailSummaryStatus = rawStatus === 'needs_reauthorization' || rawStatus === 'degraded'
      ? rawStatus : 'ok'
    return [{
      accountId, source,
      unreadCount: number(item.unreadCount),
      draftCount: typeof item.draftCount === 'number' ? number(item.draftCount) : undefined,
      status,
    }]
  })
  return { totalUnread: number(payload.totalUnread), accounts }
}

const folderRoles = new Set<ConnectedMailFolderRole>([
  'inbox', 'flagged', 'drafts', 'sent', 'archive', 'junk', 'trash', 'custom',
])

export function parseMailFolders(value: unknown): ConnectedMailFolder[] {
  const payload = record(value)
  const list = Array.isArray(value) ? records(value) : records(payload.folders)
  return list.flatMap(item => {
    const id = text(item.id)
    const name = text(item.name)
    if (!id || !name) return []
    const rawRole = text(item.role) as ConnectedMailFolderRole
    return [{
      id, name,
      role: folderRoles.has(rawRole) ? rawRole : 'custom',
      unreadCount: number(item.unreadCount),
      totalCount: typeof item.totalCount === 'number' ? number(item.totalCount) : undefined,
      selectable: item.selectable !== false,
    }]
  })
}

export function parseMailThreads(value: unknown): { items: ConnectedMailThreadSummary[]; nextCursor?: string } {
  const payload = record(value)
  const list = Array.isArray(value) ? records(value) : records(payload.items)
  const items = list.flatMap(item => {
    const id = text(item.id)
    if (!id) return []
    const refRaw = record(item.accountRef)
    const refSource = text(refRaw.source)
    const accountRef: ConnectedMailAccountRef | undefined = text(refRaw.accountId) && isMailSource(refSource)
      ? {
          source: refSource,
          accountId: text(refRaw.accountId),
          address: text(refRaw.address),
          label: text(refRaw.label) || text(refRaw.address),
          scope: text(refRaw.scope) === 'personal' ? 'personal' : 'shared',
        }
      : undefined
    return [{
      id,
      from: typeof item.from === 'string' ? item.from : null,
      subject: text(item.subject),
      snippet: text(item.snippet),
      receivedAt: typeof item.receivedAt === 'string' ? item.receivedAt : null,
      unread: item.unread === true,
      flagged: item.flagged === true,
      replied: item.replied === true,
      forwarded: item.forwarded === true,
      labelIds: Array.isArray(item.labelIds) ? item.labelIds.map(text).filter(Boolean) : undefined,
      folder: text(item.folder) || undefined,
      accountRef,
      hasAttachments: item.hasAttachments === true,
      messageCount: Math.max(1, number(item.messageCount) || 1),
    }]
  })
  const nextCursor = text(payload.nextCursor) || undefined
  return { items, nextCursor }
}

export function parseMailConversation(value: unknown): ConnectedMailConversation {
  const payload = record(value)
  const messages = records(payload.messages).flatMap(msg => {
    const id = text(msg.id)
    if (!id) return []
    const reportRaw = record(msg.deliveryReport)
    const deliveryReport = text(reportRaw.status) || text(reportRaw.diagnostic) || text(reportRaw.finalRecipient)
      ? {
          action: typeof reportRaw.action === 'string' ? reportRaw.action : null,
          diagnostic: typeof reportRaw.diagnostic === 'string' ? reportRaw.diagnostic : null,
          finalRecipient: typeof reportRaw.finalRecipient === 'string' ? reportRaw.finalRecipient : null,
          originalMessageId: typeof reportRaw.originalMessageId === 'string' ? reportRaw.originalMessageId : null,
          status: typeof reportRaw.status === 'string' ? reportRaw.status : null,
        }
      : undefined
    const inviteRaw = record(msg.calendarInvite)
    const calendarInvite: ConnectedMailCalendarInvite | undefined = text(inviteRaw.uid) && text(inviteRaw.startsAt)
      ? {
          uid: text(inviteRaw.uid),
          summary: text(inviteRaw.summary),
          startsAt: text(inviteRaw.startsAt),
          endsAt: text(inviteRaw.endsAt) || undefined,
          location: text(inviteRaw.location) || undefined,
          organizer: text(inviteRaw.organizer) || undefined,
          status: (['needs_action', 'accepted', 'tentative', 'declined'].includes(text(inviteRaw.status))
            ? text(inviteRaw.status) : 'needs_action') as ConnectedMailCalendarInvite['status'],
        }
      : undefined
    const attachments: ConnectedMailAttachment[] = records(msg.attachments).map((att, index) => ({
      index,
      filename: text(att.filename) || `attachment-${index + 1}`,
      contentType: text(att.contentType) || 'application/octet-stream',
      sizeBytes: number(att.sizeBytes),
      partId: text(att.partId) || undefined,
      contentId: text(att.contentId) || undefined,
      inline: att.inline === true,
      downloadPath: text(att.downloadPath) || undefined,
    }))
    return [{
      id,
      messageId: typeof msg.messageId === 'string' ? msg.messageId : null,
      threadId: text(msg.threadId) || text(payload.id),
      from: typeof msg.from === 'string' ? msg.from : null,
      to: Array.isArray(msg.to) ? msg.to.map(text).filter(Boolean) : [],
      cc: Array.isArray(msg.cc) ? msg.cc.map(text).filter(Boolean) : [],
      replyTo: typeof msg.replyTo === 'string' ? msg.replyTo : null,
      subject: text(msg.subject),
      receivedAt: typeof msg.receivedAt === 'string' ? msg.receivedAt : null,
      arrivedAt: typeof msg.arrivedAt === 'string' ? msg.arrivedAt : null,
      body: text(msg.body),
      bodyFormat: text(msg.bodyFormat) === 'html' ? 'html' as const : 'text' as const,
      blockedRemoteContent: msg.blockedRemoteContent === true,
      automated: msg.automated === true,
      providerSent: msg.providerSent === true,
      deliveryReport,
      attachments,
      downloadZipPath: text(msg.downloadZipPath) || undefined,
      calendarInvite,
      inReplyTo: typeof msg.inReplyTo === 'string' ? msg.inReplyTo : null,
      references: Array.isArray(msg.references) ? msg.references.map(text).filter(Boolean) : undefined,
    }]
  })
  return {
    id: text(payload.id),
    messages,
    earlierMessagesMayExist: payload.earlierMessagesMayExist === true,
  }
}

export function parseChannelsInboxUnread(value: unknown): ChannelsInboxUnreadResponse {
  const payload = record(value)
  const mapChannel = (item: ChatRecord): ChannelsInboxUnreadChannel | null => {
    const channelId = text(item.channelId)
    if (!channelId) return null
    return {
      channelId,
      threadId: text(item.threadId) || undefined,
      label: text(item.label),
      preview: text(item.preview),
      unreadCount: number(item.unreadCount),
      lastMessageAt: text(item.lastMessageAt),
      href: text(item.href) || `/channels/${channelId}`,
    }
  }
  const mapList = (raw: unknown) =>
    records(raw).map(mapChannel).filter((x): x is ChannelsInboxUnreadChannel => x !== null)
  const projects: ChannelsInboxUnreadProject[] = records(payload.projects).flatMap(proj => {
    const projectId = text(proj.projectId)
    if (!projectId) return []
    return [{
      projectId,
      name: text(proj.name),
      icon: typeof proj.icon === 'string' ? proj.icon : null,
      pictureUrl: typeof proj.pictureUrl === 'string' ? proj.pictureUrl : null,
      unreadCount: number(proj.unreadCount),
      channels: mapList(proj.channels),
    }]
  })
  return {
    projects,
    direct: mapList(payload.direct),
    shared: mapList(payload.shared),
    projectsUnreadTotal: number(payload.projectsUnreadTotal),
    directUnreadTotal: number(payload.directUnreadTotal),
    sharedUnreadTotal: number(payload.sharedUnreadTotal),
    threadsUnreadTotal: number(payload.threadsUnreadTotal),
  }
}
