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
