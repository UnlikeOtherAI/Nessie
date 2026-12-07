import {
  EMPTY_MAIL_SEARCH, isMailSource, type ComposeMode, type ConnectedMailSource, type ConnectedMailThreadFilter,
  type MailSearchFilters,
} from './mailTypes'

export type ParsedMailRoute = {
  kind: 'mail'
  scope: 'all' | 'account'
  source?: ConnectedMailSource
  accountId?: string
  folder?: string
  threadId?: string
  filter: ConnectedMailThreadFilter
  search: MailSearchFilters
}

export type ParsedComposeRoute = {
  kind: 'compose'
  source?: ConnectedMailSource
  accountId?: string
  threadId?: string
  draftId?: string
  folder?: string
  to?: string
  subject?: string
  body?: string
  mode?: ComposeMode
}

export type ParsedThreadsRoute = {
  kind: 'threads'
  unreadOnly: boolean
  focusedThreadId?: string
}

export type ParsedUnreadTriageRoute = {
  kind: 'unread'
  triageScope: 'all' | 'project' | 'direct' | 'shared'
  projectId?: string
  focusedChannelId?: string
}

export type ParsedInboxRoute =
  | ParsedMailRoute
  | ParsedComposeRoute
  | ParsedThreadsRoute
  | ParsedUnreadTriageRoute

function splitAddress(rawAddress: string): { pathname: string; query: URLSearchParams } {
  const clean = rawAddress.split('#')[0] ?? rawAddress
  const qIndex = clean.indexOf('?')
  const rawPath = qIndex >= 0 ? clean.slice(0, qIndex) : clean
  const rawQuery = qIndex >= 0 ? clean.slice(qIndex + 1) : ''
  const trimmedPath = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath
  return { pathname: trimmedPath || '/', query: new URLSearchParams(rawQuery) }
}

function appendQuery(pathname: string, query: URLSearchParams): string {
  const qs = query.toString()
  return qs ? `${pathname}?${qs}` : pathname
}

export function stripAddressQuery(rawAddress: string): string {
  return splitAddress(rawAddress).pathname
}

export function canonicalizeInboxAddress(rawAddress: string): string {
  const { pathname, query } = splitAddress(rawAddress)
  if (pathname === '/threads') return appendQuery('/channels/inbox/threads', query)
  if (pathname === '/unread-messages') return appendQuery('/channels/inbox/unread', query)
  if (pathname === '/mail' || pathname === '/mail/all' || pathname === '/mail/inbox') {
    return appendQuery('/channels/inbox/all', query)
  }
  if (pathname === '/mail/compose') return appendQuery('/channels/inbox/compose', query)
  if (pathname.startsWith('/mail/')) {
    return appendQuery('/channels/inbox/mail/' + pathname.slice('/mail/'.length), query)
  }
  if (pathname === '/channels/inbox' || pathname === '/channels/inbox/mail') {
    return appendQuery('/channels/inbox/all', query)
  }
  return appendQuery(pathname, query)
}

function parseFilter(value: string | null): ConnectedMailThreadFilter {
  if (value === 'unread' || value === 'flagged' || value === 'files') return value
  return 'all'
}

function parseSearch(query: URLSearchParams): MailSearchFilters {
  return {
    query: query.get('query') ?? query.get('q') ?? EMPTY_MAIL_SEARCH.query,
    from: query.get('from') ?? '',
    to: query.get('to') ?? '',
    subject: query.get('subject') ?? '',
    since: query.get('since') ?? '',
  }
}

function parseComposeMode(query: URLSearchParams): ComposeMode | undefined {
  const value = query.get('mode')
  if (value === 'reply_all' || query.get('replyAll') === '1') return 'replyAll'
  if (value === 'new' || value === 'reply' || value === 'replyAll' || value === 'forward') return value
  if (query.has('forward')) return 'forward'
  return undefined
}

const mailAccountRe = /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)$/i
const mailShortThreadRe = /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)\/([^/]+)$/i
const mailThreadRe = /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)\/threads\/([^/]+)$/i
const mailComposeRe = /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)\/compose$/i
const inboxThreadRe = /^\/channels\/inbox\/threads\/([^/]+)$/i
const inboxProjectRe = /^\/channels\/inbox\/projects\/([^/]+)$/i

const decodeSegment = (value: string): string => {
  try { return decodeURIComponent(value) } catch { return value }
}

export function parseInboxRoute(rawAddress: string): ParsedInboxRoute | null {
  const { pathname, query } = splitAddress(canonicalizeInboxAddress(rawAddress))
  if (query.has('agentCard')) return null
  if (pathname === '/channels/inbox/unread' && query.has('channelId')) return null
  const filter = parseFilter(query.get('filter'))
  const search = parseSearch(query)

  if (pathname === '/channels/inbox/all') {
    const sourceRaw = query.get('source') ?? ''
    const accountId = query.get('accountId') ?? undefined
    const threadId = query.get('threadId') ?? undefined
    return {
      kind: 'mail',
      scope: 'all',
      source: isMailSource(sourceRaw) ? sourceRaw : undefined,
      accountId,
      folder: query.get('folder') ?? undefined,
      threadId,
      filter,
      search,
    }
  }

  if (pathname === '/channels/inbox/compose' || pathname === '/channels/inbox/mail/compose') {
    const sourceRaw = query.get('source') ?? ''
    return {
      kind: 'compose',
      source: isMailSource(sourceRaw) ? sourceRaw : undefined,
      accountId: query.get('accountId') ?? undefined,
      threadId: query.get('threadId') ?? undefined,
      draftId: query.get('draftId') ?? undefined,
      folder: query.get('folder') ?? undefined,
      to: query.get('to') ?? undefined,
      subject: query.get('subject') ?? undefined,
      body: query.get('body') ?? undefined,
      mode: parseComposeMode(query),
    }
  }

  const composeMatch = mailComposeRe.exec(pathname)
  if (composeMatch) {
    const sourceRaw = decodeSegment(composeMatch[1]!)
    if (!isMailSource(sourceRaw)) return null
    return {
      kind: 'compose',
      source: sourceRaw,
      accountId: decodeSegment(composeMatch[2]!),
      threadId: query.get('threadId') ?? undefined,
      draftId: query.get('draftId') ?? undefined,
      folder: query.get('folder') ?? undefined,
      to: query.get('to') ?? undefined,
      subject: query.get('subject') ?? undefined,
      body: query.get('body') ?? undefined,
      mode: parseComposeMode(query),
    }
  }

  const threadMatch = mailThreadRe.exec(pathname)
  if (threadMatch) {
    const sourceRaw = decodeSegment(threadMatch[1]!)
    if (!isMailSource(sourceRaw)) return null
    return {
      kind: 'mail',
      scope: 'account',
      source: sourceRaw,
      accountId: decodeSegment(threadMatch[2]!),
      threadId: decodeSegment(threadMatch[3]!),
      folder: query.get('folder') ?? undefined,
      filter,
      search,
    }
  }

  const shortThreadMatch = mailShortThreadRe.exec(pathname)
  if (shortThreadMatch && shortThreadMatch[3]!.toLowerCase() !== 'compose') {
    const sourceRaw = decodeSegment(shortThreadMatch[1]!)
    if (!isMailSource(sourceRaw)) return null
    return {
      kind: 'mail',
      scope: 'account',
      source: sourceRaw,
      accountId: decodeSegment(shortThreadMatch[2]!),
      threadId: decodeSegment(shortThreadMatch[3]!),
      folder: query.get('folder') ?? undefined,
      filter,
      search,
    }
  }

  const accountMatch = mailAccountRe.exec(pathname)
  if (accountMatch) {
    const sourceRaw = decodeSegment(accountMatch[1]!)
    if (!isMailSource(sourceRaw)) return null
    return {
      kind: 'mail',
      scope: 'account',
      source: sourceRaw,
      accountId: decodeSegment(accountMatch[2]!),
      folder: query.get('folder') ?? 'INBOX',
      threadId: query.get('threadId') ?? undefined,
      filter,
      search,
    }
  }

  if (pathname === '/channels/inbox/threads') {
    return {
      kind: 'threads',
      unreadOnly: query.get('unread') === 'true' || query.get('unread') === '1',
    }
  }

  const inboxThreadMatch = inboxThreadRe.exec(pathname)
  if (inboxThreadMatch) {
    const focusedId = decodeSegment(inboxThreadMatch[1]!)
    const sourceRaw = query.get('source') ?? ''
    const accountId = query.get('accountId') ?? undefined
    if (isMailSource(sourceRaw) && accountId) {
      return {
        kind: 'mail',
        scope: 'account',
        source: sourceRaw,
        accountId,
        threadId: focusedId,
        folder: query.get('folder') ?? undefined,
        filter,
        search,
      }
    }
    return {
      kind: 'threads',
      unreadOnly: query.get('unread') === 'true' || query.get('unread') === '1',
      focusedThreadId: focusedId,
    }
  }

  if (pathname === '/channels/inbox/unread') {
    return {
      kind: 'unread',
      triageScope: 'all',
      focusedChannelId: query.get('channelId') ?? undefined,
    }
  }

  const projectMatch = inboxProjectRe.exec(pathname)
  if (projectMatch) {
    return {
      kind: 'unread',
      triageScope: 'project',
      projectId: decodeSegment(projectMatch[1]!),
      focusedChannelId: query.get('channelId') ?? undefined,
    }
  }

  if (pathname === '/channels/inbox/direct') {
    return {
      kind: 'unread',
      triageScope: 'direct',
      focusedChannelId: query.get('channelId') ?? undefined,
    }
  }

  if (pathname === '/channels/inbox/shared') {
    return {
      kind: 'unread',
      triageScope: 'shared',
      focusedChannelId: query.get('channelId') ?? undefined,
    }
  }

  return null
}

export function buildMailAccountPath(
  source?: ConnectedMailSource,
  accountId?: string,
  folder?: string,
): string {
  if (!source || !accountId) return '/channels/inbox/all'
  const base = `/channels/inbox/mail/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
  if (!folder || folder === 'INBOX') return base
  return `${base}?folder=${encodeURIComponent(folder)}`
}

export function buildMailThreadPath(
  source: ConnectedMailSource,
  accountId: string,
  threadId: string,
  folder?: string,
): string {
  const base = `/channels/inbox/mail/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
    + `/threads/${encodeURIComponent(threadId)}`
  if (!folder) return base
  return `${base}?folder=${encodeURIComponent(folder)}`
}

export function buildMailAccountSettingsPath(
  source: ConnectedMailSource,
  accountId: string,
  scope?: string,
): string {
  const encoded = encodeURIComponent(accountId)
  if (source === 'mailbox') {
    return scope === 'personal' ? `/settings/accounts/mailbox:${encoded}` : `/admin/connections/mailbox:${encoded}`
  }
  return `/settings/accounts/comms:${encoded}`
}

export function buildMailComposePath(options?: {
  source?: ConnectedMailSource
  accountId?: string
  threadId?: string
  draftId?: string
  folder?: string
  to?: string
  subject?: string
  mode?: ComposeMode
}): string {
  const base = options?.source && options.accountId
    ? `/channels/inbox/mail/${encodeURIComponent(options.source)}/${encodeURIComponent(options.accountId)}/compose`
    : '/channels/inbox/mail/compose'
  const query = new URLSearchParams()
  if (options?.folder) query.set('folder', options.folder)
  if (options?.threadId) query.set('threadId', options.threadId)
  if (options?.draftId) query.set('draftId', options.draftId)
  if (options?.to) query.set('to', options.to)
  if (options?.subject) query.set('subject', options.subject)
  if (options?.mode) query.set('mode', options.mode)
  return appendQuery(base, query)
}
