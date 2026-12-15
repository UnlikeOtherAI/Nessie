import { isEmbedId, SITE_AGENT_EMBED_PROTOCOL } from './embed-contract.js'
import { isRecord } from './contract.js'

export type SiteAgentSessionRequest = {
  protocol: typeof SITE_AGENT_EMBED_PROTOCOL; type: 'session_request'; installationId: string; attempt: string
}
export const readSiteAgentSessionRequest = (value: unknown): SiteAgentSessionRequest | null =>
  isRecord(value) && Object.keys(value).length === 4 && value.protocol === SITE_AGENT_EMBED_PROTOCOL
    && value.type === 'session_request' && isEmbedId(value.installationId) && isEmbedId(value.attempt)
    ? value as SiteAgentSessionRequest : null

/** Only an opaque, one-use, server-bound grant crosses this channel. Never a bearer or refresh credential. */
export const requestSiteAgentSession = (input: {
  installationId: string; hostOrigin: string; signal: AbortSignal; mode?: 'host'
}): Promise<string | null> => new Promise((resolve, reject) => {
  const attempt = crypto.randomUUID()
  const cleanup = () => {
    window.removeEventListener('message', receive)
    input.signal.removeEventListener('abort', abort)
    clearTimeout(timer)
  }
  const abort = () => { cleanup(); reject(new DOMException('Context retired', 'AbortError')) }
  const receive = (event: MessageEvent<unknown>) => {
    const value = event.data
    if (event.source !== window.parent || event.origin !== input.hostOrigin || !isRecord(value)
      || Object.keys(value).length !== 5 || value.protocol !== SITE_AGENT_EMBED_PROTOCOL
      || value.type !== 'session_handoff' || value.installationId !== input.installationId
      || value.attempt !== attempt || (value.token !== null && (typeof value.token !== 'string'
        || value.token.length > 4096
        || (value.token !== '' && !value.token.startsWith(input.mode === 'host' ? 'nessie-site-host-v1.' : 'nessie-site-session-v1.'))))) return
    cleanup()
    if (value.token === '') reject(new Error('host_session_failed'))
    else resolve(value.token as string | null)
  }
  const timer = setTimeout(() => { cleanup(); reject(new Error('host_connection_failed')) }, 15_000)
  window.addEventListener('message', receive)
  input.signal.addEventListener('abort', abort, { once: true })
  if (input.signal.aborted) { abort(); return }
  window.parent.postMessage({ protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'session_request',
    installationId: input.installationId, attempt }, input.hostOrigin)
})
