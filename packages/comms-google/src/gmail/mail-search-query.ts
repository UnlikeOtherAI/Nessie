/**
 * The Gmail `q` string for the mail surface, and the corpus it may reach.
 *
 * Gmail search is the provider's own language, so the person's query passes
 * through unchanged. Structured filters are added as Gmail operators only when
 * they can be written without changing their meaning; anything else is refused
 * with the field that could not be expressed, never approximated.
 */

/** A filter value Gmail's search language cannot carry faithfully. */
export class GmailSearchFilterError extends Error {
  constructor(readonly field: 'query' | 'from' | 'to' | 'subject' | 'since' | 'before' | 'folder') {
    super(`[comms-google] Gmail search cannot express this ${field} filter`)
    this.name = 'GmailSearchFilterError'
  }
}

export type GmailMailSearchFilters = {
  query?: string
  unreadOnly?: boolean
  flaggedOnly?: boolean
  hasAttachments?: boolean
  /** Gmail `from:` — matches the sender's address or name as Gmail tokenizes them. */
  from?: string
  /** Gmail `subject:` — a phrase match on Gmail's tokenized subject. */
  subject?: string
  /** Gmail `after:<epoch seconds>` at this instant (callers pass UTC midnight). */
  since?: Date
  /** Gmail `before:<epoch seconds>`. */
  before?: Date
  /** Gmail `to:`. */
  to?: string
  /** A role (`inbox`, `archive`, …) or a Gmail label id from `listGmailFolders`. */
  folder?: string
  filter?: 'all' | 'unread' | 'flagged' | 'files' | 'attachments'
}

const ROLE_LABELS: Record<string, string> = {
  inbox: 'INBOX', flagged: 'STARRED', drafts: 'DRAFT', sent: 'SENT', trash: 'TRASH', spam: 'SPAM', junk: 'SPAM',
}

/** Gmail has no Archive label: it is whatever left the inbox without being binned. */
const ARCHIVE_TERMS = ['-in:inbox', '-in:trash', '-in:spam']

/** The label a folder selects, or null for none (no folder, or the archive search). */
export const gmailFolderLabelId = (folder: string | undefined): string | null => {
  if (folder === undefined || folder.toLowerCase() === 'archive') return null
  const label = ROLE_LABELS[folder.toLowerCase()] ?? folder
  if (!/^[^\s\p{Cc}]{1,200}$/u.test(label)) throw new GmailSearchFilterError('folder')
  return label
}

/**
 * - `personal`: the owner's whole Gmail search, as the Clients Mail page offers.
 * - `shared`: the shared-channel sync corpus, received and sent mail only.
 * - `external`: a program outside Nessie. Every match must come from a message
 *   that is neither a draft, spam nor trash, so the existence of a thread can
 *   never reveal text that only a draft or a junk message contains.
 */
export type GmailSearchCorpus = 'personal' | 'shared' | 'external'

// Operators Gmail always applies at the top level of the query. Gmail binds
// OR more tightly than the implicit AND, so a person's query wrapped in one
// balanced group cannot turn these into alternatives.
const EXTERNAL_EXCLUSIONS = ['-in:draft', '-in:spam', '-in:trash']

const balanced = (value: string): boolean => {
  const closing: Record<string, string> = { '(': ')', '{': '}' }
  const stack: string[] = []
  let quoted = false
  for (const character of value) {
    if (character === '"') quoted = !quoted
    if (quoted) continue
    if (character === '(' || character === '{') stack.push(closing[character]!)
    else if (character === ')' || character === '}') {
      if (stack.pop() !== character) return false
    }
  }
  return !quoted && stack.length === 0
}

// A quoted phrase has no escape in Gmail, so a quote or a control character
// inside the value would end or corrupt it.
const phrase = (field: 'from' | 'to' | 'subject', value: string | undefined): string | undefined => {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (!trimmed || /["\p{Cc}]/u.test(trimmed)) throw new GmailSearchFilterError(field)
  return `${field}:"${trimmed}"`
}

const instant = (field: 'since' | 'before', value: Date | undefined): string | undefined => {
  if (value === undefined) return undefined
  const milliseconds = value.getTime()
  if (!Number.isFinite(milliseconds) || milliseconds < 0) throw new GmailSearchFilterError(field)
  return `${field === 'since' ? 'after' : 'before'}:${Math.floor(milliseconds / 1000)}`
}

const FILTER_TERMS: Record<string, string> = {
  unread: 'is:unread', flagged: 'is:starred', files: 'has:attachment', attachments: 'has:attachment',
}

export const gmailMailSearchQuery = (
  filters: GmailMailSearchFilters,
  corpus: GmailSearchCorpus,
): string | undefined => {
  const query = filters.query?.trim()
  if (corpus === 'external' && query && !balanced(query)) throw new GmailSearchFilterError('query')
  const terms = [
    corpus === 'shared' ? '{in:inbox in:sent}' : undefined,
    query ? (corpus === 'external' ? `(${query})` : query) : undefined,
    phrase('from', filters.from),
    phrase('to', filters.to),
    phrase('subject', filters.subject),
    instant('since', filters.since),
    instant('before', filters.before),
    filters.unreadOnly && filters.filter !== 'unread' ? 'is:unread' : undefined,
    filters.flaggedOnly && filters.filter !== 'flagged' ? 'is:starred' : undefined,
    filters.hasAttachments && filters.filter !== 'files' && filters.filter !== 'attachments'
      ? 'has:attachment' : undefined,
    filters.filter ? FILTER_TERMS[filters.filter] : undefined,
    ...(filters.folder?.toLowerCase() === 'archive' ? ARCHIVE_TERMS : []),
    ...(corpus === 'external' ? EXTERNAL_EXCLUSIONS : []),
  ].filter((term): term is string => Boolean(term))
  return terms.length > 0 ? terms.join(' ') : undefined
}
