import type {
  WebsiteChatConversation,
  WebsiteChatEvent,
  WebsiteChatMessage,
  WebsiteChatPublicConfig,
} from '@nessie/schemas'
import type { WebsiteChatTransport } from '../index.js'

/*
 * The wire the widget speaks to the API (docs/plans/2026-10-16-website-chat/
 * api.md → "Public routes"): base `/api/widget/v1/:key`, no cookies, the
 * visitor token as a bearer, a long poll for events. This is the only file
 * in the package that dials, and it dials only the origin its own script
 * was served from (the eslint egress allowlist names it).
 */

export type WidgetFetch = (input: string, init?: RequestInit) => Promise<Response>

const browserPrimaryLanguage = (): string | null => {
  if (typeof document !== 'undefined' && document.documentElement.lang) return document.documentElement.lang
  if (typeof navigator === 'undefined') return null
  return navigator.languages?.[0] || navigator.language || null
}

/** The API's one error envelope is `{ error: { code, message } }`; the code becomes the Error's message. */
const errorCode = (body: unknown): string | null => {
  if (typeof body !== 'object' || body === null || !('error' in body)) return null
  const { error } = body
  if (typeof error !== 'object' || error === null || !('code' in error) || typeof error.code !== 'string') return null
  return error.code
}

const failure = async (response: Response): Promise<Error> => {
  let code: string | null = null
  try {
    code = errorCode(await response.json())
  } catch {
    // No JSON body: the status is all there is.
  }
  return new Error(code ?? `HTTP_${response.status}`)
}

export const createApiTransport = (
  input: {
    apiOrigin: string
    key: string
    fetch?: WidgetFetch
    /** Test seam for the browser's primary locale; production reads navigator directly. */
    browserPrimaryLanguage?: () => string | null
  },
): WebsiteChatTransport => {
  const dial: WidgetFetch = input.fetch ?? ((url, init) => fetch(url, init))
  const base = `${input.apiOrigin.replace(/\/+$/, '')}/api/widget/v1/${encodeURIComponent(input.key)}`

  const request = (
    path: string,
    options: { method: 'GET' | 'POST'; token?: string; body?: unknown },
  ): Promise<Response> => {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (options.token) headers.Authorization = `Bearer ${options.token}`
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    return dial(`${base}${path}`, {
      method: options.method,
      mode: 'cors',
      credentials: 'omit',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  }

  const read = async <T>(response: Response): Promise<T> => {
    if (!response.ok) throw await failure(response)
    const body: T = await response.json()
    return body
  }

  return {
    config: async () => {
      const language = (input.browserPrimaryLanguage ?? browserPrimaryLanguage)()
      const query = language ? `?language=${encodeURIComponent(language)}` : ''
      return read<WebsiteChatPublicConfig>(await request(`/config${query}`, { method: 'GET' }))
    },
    start: async (startInput) =>
      read<WebsiteChatConversation>(await request('/conversations', { method: 'POST', body: startInput })),
    resume: async (conversationId, visitorToken) => {
      const response = await request(`/conversations/${encodeURIComponent(conversationId)}`, {
        method: 'GET',
        token: visitorToken,
      })
      // Gone, or the token no longer matches: the browser forgets the conversation. A refused origin
      // (403) is the page's standing, not the conversation's, and is reported rather than forgotten.
      if (response.status === 401 || response.status === 404) return null
      return read<WebsiteChatConversation>(response)
    },
    send: async (conversation, messageInput) =>
      read<WebsiteChatMessage>(
        await request(`/conversations/${encodeURIComponent(conversation.conversationId)}/messages`, {
          method: 'POST',
          token: conversation.visitorToken,
          body: messageInput,
        }),
      ),
    events: async (conversation, cursor, waitMs) => {
      const query = new URLSearchParams({ wait: String(waitMs) })
      if (cursor) query.set('after', cursor)
      const response = await request(
        `/conversations/${encodeURIComponent(conversation.conversationId)}/events?${query.toString()}`,
        { method: 'GET', token: conversation.visitorToken },
      )
      return read<{ events: WebsiteChatEvent[]; cursor: string | null }>(response)
    },
  }
}
