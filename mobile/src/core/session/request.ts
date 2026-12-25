import type { SignedInSession } from '../contract'
import type { SessionStore } from './store'

/** The team or the person changed while a request was on its way. Its answer belongs to nobody now. */
export class SessionEndedError extends Error {
  constructor() {
    super('The session this request belonged to has ended.')
    this.name = 'SessionEndedError'
  }
}

type Init = { method?: string; body?: unknown; signal?: AbortSignal }
type Request = { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }
type Fetch = (url: string, init: Request) => Promise<Response>

/**
 * Bearer requests to the API origin for work that has no native screen. A 401
 * renews once through the session module; two requests refused together share
 * one renewal, and a request refused with an older bearer uses the new one.
 */
export const createSessionRequest = (
  store: Pick<SessionStore, 'session' | 'restore'>, apiOrigin: string, send: Fetch = fetch,
) => {
  let renewal: Promise<unknown> | undefined
  const renew = (session: SignedInSession): Promise<unknown> =>
    renewal ??= store.restore(session.slot).finally(() => { renewal = undefined })

  return async (path: string, init: Init = {}): Promise<Response> => {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('A request names a path on the API origin.')
    const started = store.session()
    if (!started) throw new SessionEndedError()
    const current = (): SignedInSession => {
      const session = store.session()
      if (!session || session.generation !== started.generation) throw new SessionEndedError()
      return session
    }
    const attempt = (token: string): Promise<Response> => send(apiOrigin + path, {
      method: init.method ?? 'GET',
      headers: {
        accept: 'application/json', authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(init.signal ? { signal: init.signal } : {}),
    })
    const response = await attempt(started.token)
    const session = current()
    if (response.status !== 401) return response
    if (session.token === started.token) await renew(session)
    const renewed = current()
    if (renewed.token === started.token) return response
    const answer = await attempt(renewed.token)
    current()
    return answer
  }
}

export type SessionRequest = ReturnType<typeof createSessionRequest>
