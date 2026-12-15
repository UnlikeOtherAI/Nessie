export type LinkShareMessage = {
  type: 'nessie:share-link'
  id: string
  title: string
  url: string
}
export type LinkShareOutcome = 'opened' | 'dismissed' | 'failed'

/** iOS ignores content.title; supply the document name as its shared message. */
export const nativeLinkShareContent = (message: LinkShareMessage, platform: string): {
  message: string; title?: string; url?: string
} => platform === 'ios'
  ? { message: message.title, url: message.url }
  : { title: message.title, message: `${message.title}\n${message.url}` }


/** Only the trusted web document can receive a correlated response. */
export const linkShareRequestId = (value: unknown, source: string, adminUrl: string): string | null => {
  if (!value || typeof value !== 'object') return null
  const message = value as Partial<LinkShareMessage>
  if (message.type !== 'nessie:share-link' || typeof message.id !== 'string'
    || !/^[\w-]{1,80}$/.test(message.id)) return null
  try { return new URL(source).origin === new URL(adminUrl).origin ? message.id : null }
  catch { return null }
}

/** Accept only credential-free document links from the hosted admin document. */
export const parseLinkShareMessage = (value: unknown, source: string, adminUrl: string): LinkShareMessage | null => {
  if (!linkShareRequestId(value, source, adminUrl)) return null
  const message = value as Partial<LinkShareMessage>
  if (typeof message.title !== 'string' || message.title.length > 500
    || typeof message.url !== 'string' || message.url.length > 2048) return null
  try {
    const url = new URL(message.url)
    const origin = new URL(adminUrl).origin
    if (new URL(source).origin !== origin || url.origin !== origin
      || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) return null
    if (!/\/knowledge-base\/spaces\/[^/]+$/.test(url.pathname)
      || [...url.searchParams.keys()].some(key => key !== 'pageId')
      || url.searchParams.getAll('pageId').length !== 1 || !url.searchParams.get('pageId')) return null
    return message as LinkShareMessage
  } catch { return null }
}

export const linkShareResultScript = (id: string, outcome: LinkShareOutcome): string =>
  `window.dispatchEvent(new CustomEvent('nessie:native-link-share-result', { detail: ${JSON.stringify({ id, outcome })} }));`

/** One OS sheet at a time; navigation retires its acknowledgement, not the person's OS action. */
export const createNativeLinkSharer = (
  share: (message: LinkShareMessage) => Promise<LinkShareOutcome>,
  reply: (id: string, outcome: LinkShareOutcome) => void,
): { receive: (message: LinkShareMessage) => Promise<void>; retire: () => void } => {
  let busy = false
  let generation = 0
  return {
    retire: () => { generation += 1 },
    receive: async message => {
      if (busy) { reply(message.id, 'failed'); return }
      busy = true
      const current = generation
      let outcome: LinkShareOutcome
      try { outcome = await share(message) } catch { outcome = 'failed' }
      finally { busy = false }
      if (generation === current) reply(message.id, outcome)
    },
  }
}
