import { EmailRecipientSchema, type ConnectedMailMessage } from './connected-mail.js'

export type MailReplyMode = 'sender' | 'all'
type ReplyHeaders = Pick<ConnectedMailMessage, 'from' | 'to' | 'cc' | 'replyTo'>

/** A provider already split these header entries; never guess from a name or accept header injection. */
const replyAddress = (raw: string | null | undefined): string | null => {
  if (!raw || /[\r\n]/u.test(raw)) return null
  const token = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/u.exec(raw.trim())
  const parsed = EmailRecipientSchema.safeParse(token?.[1] ?? token?.[2])
  return parsed.success ? parsed.data : null
}

/** The entries of an address header. A comma inside a quoted display name does not separate two of them. */
export const mailAddressEntries = (value: string): string[] => {
  const entries: string[] = []
  let current = ''
  let escaped = false
  let quoted = false
  for (const character of value) {
    if (character === '"' && !escaped) quoted = !quoted
    if (character === ',' && !quoted) {
      entries.push(current)
      current = ''
    } else current += character
    escaped = character === '\\' && !escaped
  }
  return [...entries, current].map((entry) => entry.trim()).filter(Boolean)
}

/** One recipient plan for an unsent ordinary reply. Never infer or carry Bcc. */
export const mailReplyRecipients = (message: ReplyHeaders, ownAddress: string, mode: MailReplyMode = 'sender') => {
  const seen = new Set<string>()
  const own = replyAddress(ownAddress)
  if (!own) return { to: [], cc: [] }
  seen.add(own)
  const unique = (values: Array<string | null | undefined>): string[] => values.flatMap(raw => {
    const address = replyAddress(raw)
    if (!address || seen.has(address)) return []
    seen.add(address)
    return [address]
  })
  const asked = mailAddressEntries(message.replyTo ?? '')
  // A Reply-To that names only this mailbox asks for nothing; one that cannot be read is never guessed around.
  const senders = asked.some((entry) => replyAddress(entry) !== own) ? asked : [message.from]
  const to = unique(mode === 'all' ? [...senders, ...message.to] : senders)
  const cc = mode === 'all' ? unique(message.cc) : []
  return { to, cc }
}

/** What a header can carry of an id, brackets aside: printable ASCII, on a line of its own (RFC 5322 2.1.1, 3.6.4). */
const MESSAGE_ID = /^[\x21-\x3b\x3d\x3f-\x7e]{1,900}$/u
export const isMessageId = (value: string): boolean => MESSAGE_ID.test(value)

/** The ids in a threading header, in their senders' spelling. Comments between them, and what no header can carry, are left out. */
const messageIdsIn = (value: string | null | undefined): string[] => {
  if (!value) return []
  const bracketed = [...value.matchAll(/<([^<>]*)>/gu)].map((match) => match[1]!.trim())
  if (bracketed.length) return bracketed.filter(isMessageId)
  // Nessie keeps ids bare. Among several words only what looks like an id is one.
  const words = value.trim().split(/\s+/u)
  return words.filter((word) => isMessageId(word) && (words.length === 1 || word.includes('@')))
}

/** RFC 5322 3.6.4 asks for the whole chain; a long one keeps its root and its newest ids. */
const MAX_REPLY_REFERENCES = 30

/** The `References` a reply to a message carries, from that message's own three headers as written. */
export const replyReferencesOf = (message: {
  messageId: string | null | undefined
  inReplyTo: string | null | undefined
  references: readonly string[]
}): string[] => {
  const own = messageIdsIn(message.messageId)[0]
  if (!own) return []
  const named = message.references.flatMap(messageIdsIn)
  const earlier = named.length ? named : messageIdsIn(message.inReplyTo)
  const chain = [...new Set([...earlier.filter(id => id !== own), own])]
  return chain.length > MAX_REPLY_REFERENCES ? [chain[0]!, ...chain.slice(1 - MAX_REPLY_REFERENCES)] : chain
}

/**
 * Both threading headers of a reply. `inReplyTo` may arrive lower-cased, as
 * Nessie keeps ids for its own lookups; the chain has the exact spelling.
 */
export const replyThreadHeaders = (reply: {
  inReplyTo?: string | null
  references?: readonly string[]
}): { inReplyTo?: string; references?: string[] } => {
  const parent = messageIdsIn(reply.inReplyTo)[0]
  if (!parent) return {}
  const chain = (reply.references ?? []).flatMap(messageIdsIn)
  const exact = chain.find(id => id.toLowerCase() === parent.toLowerCase())
  return { inReplyTo: exact ?? parent, references: exact ? chain : [...chain, parent] }
}
