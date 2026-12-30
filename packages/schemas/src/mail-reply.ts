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
  const sender = message.replyTo || message.from
  const to = unique(mode === 'all' ? [sender, ...message.to] : [sender])
  const cc = mode === 'all' ? unique(message.cc) : []
  return { to, cc }
}

/** An id without its angle brackets, in its sender's spelling. */
const bareMessageId = (value: string): string => value.trim().replace(/^<+/u, '').replace(/>+$/u, '').trim()

/** RFC 5322 3.6.4 asks for the whole chain; a long one keeps its root and its newest ids. */
const MAX_REPLY_REFERENCES = 30

/** The `References` a reply to a message carries, from that message's own three headers as written. */
export const replyReferencesOf = (message: {
  messageId: string | null | undefined
  inReplyTo: string | null | undefined
  references: readonly string[]
}): string[] => {
  const own = bareMessageId(message.messageId ?? '')
  if (!own) return []
  const earlier = message.references.length ? message.references : message.inReplyTo ? [message.inReplyTo] : []
  const chain = [...new Set([...earlier.map(bareMessageId).filter(id => id && !/\s/u.test(id) && id !== own), own])]
    .filter(id => id.length <= 1000)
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
  const parent = bareMessageId(reply.inReplyTo ?? '')
  if (!parent) return {}
  const chain = (reply.references ?? []).map(bareMessageId).filter(Boolean)
  const exact = chain.find(id => id.toLowerCase() === parent.toLowerCase())
  return { inReplyTo: exact ?? parent, references: exact ? chain : [...chain, parent] }
}
