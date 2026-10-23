import { appDocumentPath } from './team-path'

const PROTOCOL = 'nessie.site-agent.auth.v1'
export const SITE_AGENT_SIGN_IN_PROTOCOL = PROTOCOL

/** A UOA-issued one-use grant travels only between the service-origin popup and its exact iframe opener. */
export const signInSiteAgent = (installationId: string, redeem: (code: string) => Promise<void>,
  hostOrigin?: string): Promise<void> => {
  const attempt = crypto.randomUUID()
  const url = new URL(appDocumentPath(`/site-agent/sign-in/${encodeURIComponent(installationId)}`), window.location.origin)
  url.searchParams.set('attempt', attempt)
  if (hostOrigin) url.searchParams.set('hostOrigin', hostOrigin)
  const popup = window.open(url, `nessie-site-agent-${attempt}`, 'popup,width=480,height=680')
  if (!popup) return Promise.reject(new Error('popup_blocked'))
  return new Promise((resolve, reject) => {
    const cleanup = () => { window.removeEventListener('message', receive); clearTimeout(timeout); clearInterval(closed) }
    const receive = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin || event.source !== popup || !event.data
        || typeof event.data !== 'object') return
      const value = event.data as Record<string, unknown>
      if (Object.keys(value).some((key) => !['protocol', 'type', 'attempt', 'installationId', 'code'].includes(key))
        || value.protocol !== PROTOCOL || value.type !== 'login-code' || value.attempt !== attempt
        || value.installationId !== installationId || typeof value.code !== 'string'
        || (hostOrigin ? value.code.length > 4096 || !value.code.startsWith('nessie-site-session-v1.')
          : !/^[A-Za-z0-9_-]{43}$/.test(value.code))) return
      cleanup()
      void redeem(value.code).then(resolve, reject)
    }
    const timeout = setTimeout(() => { cleanup(); reject(new Error('sign_in_expired')) }, 5 * 60_000)
    const closed = setInterval(() => { if (popup.closed) { cleanup(); reject(new Error('popup_closed')) } }, 500)
    window.addEventListener('message', receive)
  })
}
