import type { safeFetch } from '@nessie/runtime'

import type { MetaAppConfig } from '../src/config.js'

export const config: MetaAppConfig = {
  appId: '4242',
  appSecret: 'app-secret-never-in-a-url',
  webhookVerifyToken: 'verify-token',
  loginConfigId: null,
  graphVersion: 'v26.0',
  humanAgentTag: false,
}

export type CapturedRequest = {
  url: URL
  method: string
  headers: Headers
  body: string | null
  options: unknown
}

type Reply = Response | Error | ((request: CapturedRequest) => Response)

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export const graphError = (status: number, code: number, subcode?: number, message = 'Meta text') =>
  json({ error: { message, type: 'OAuthException', code, ...(subcode ? { error_subcode: subcode } : {}) } }, status)

/** A scripted Graph API: one reply per request, in order, with every request captured. */
export const fakeGraph = (replies: Reply[]) => {
  const requests: CapturedRequest[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit, options?: unknown) => {
    const request: CapturedRequest = {
      url: new URL(input instanceof Request ? input.url : input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
      options,
    }
    requests.push(request)
    const reply = replies.shift()
    if (!reply) throw new Error(`unexpected request ${request.method} ${request.url.pathname}`)
    if (reply instanceof Error) throw reply
    return typeof reply === 'function' ? reply(request) : reply
  }) as typeof safeFetch
  return { fetchImpl, requests }
}
