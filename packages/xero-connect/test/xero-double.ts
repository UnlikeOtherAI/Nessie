import type { PinnedFetch } from '@nessie/runtime/url-safety'

import type { XeroHttpOptions } from '../src/index.js'

/**
 * A scripted stand-in for api.xero.com beneath the real `pinnedFetch`: the
 * sender validates, pins and dials exactly as in production, and the dial
 * lands here instead of a socket. Every request that reached it is recorded
 * as it was sent. Nothing in these tests talks to Xero.
 */

export type RecordedRequest = {
  method: string
  url: string
  headers: Record<string, string>
  /** The raw body: JSON text, or an upload's bytes. */
  body: string | Uint8Array | undefined
  /** The body parsed, when it was JSON. */
  json: unknown
}

export type ScriptedAnswer = { status?: number; bytes?: Uint8Array; json?: unknown; headers?: Record<string, string> }

export type XeroDouble = {
  requests: RecordedRequest[]
  sleeps: number[]
  http: XeroHttpOptions
}

const PUBLIC_ADDRESS = '93.184.216.34'

const bodyOf = (body: unknown): string | Uint8Array | undefined => {
  if (body === undefined || body === null) return undefined
  if (typeof body === 'string' || body instanceof Uint8Array) return body
  throw new Error(`unexpected request body type ${typeof body}`)
}

export const createXeroDouble = (answer: (request: RecordedRequest) => ScriptedAnswer | undefined): XeroDouble => {
  const requests: RecordedRequest[] = []
  const sleeps: number[] = []
  const fetchImpl: PinnedFetch = async (url, init) => {
    const body = bodyOf(init.body)
    let json: unknown
    if (typeof body === 'string') {
      try {
        json = JSON.parse(body)
      } catch {
        json = undefined
      }
    }
    const request: RecordedRequest = {
      method: init.method ?? 'GET',
      url: url.toString(),
      headers: Object.fromEntries(new Headers(init.headers as ConstructorParameters<typeof Headers>[0]).entries()),
      body,
      json,
    }
    requests.push(request)
    const scripted = answer(request) ?? { status: 404, json: { Message: 'No such route in the double' } }
    const responseBody = scripted.bytes ? Buffer.from(scripted.bytes)
      : scripted.json === undefined ? null : JSON.stringify(scripted.json)
    return new Response(responseBody, {
      status: scripted.status ?? 200,
      headers: { 'content-type': 'application/json', ...scripted.headers },
    })
  }
  return {
    requests,
    sleeps,
    http: {
      fetchImpl,
      resolveHost: async () => [PUBLIC_ADDRESS],
      sleep: async (milliseconds) => { sleeps.push(milliseconds) },
    },
  }
}

export const TENANT_ID = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f60718293'
export const ACCESS_TOKEN = 'test-access-token.not-a-real-token'
export const BILL_ID = '0f0e0d0c-0b0a-4908-8706-050403020100'
export const CONTACT_ID = '11111111-2222-4333-8444-555555555555'
export const ATTACHMENT_ID = '99999999-8888-4777-8666-555555555555'

/** The path and query of a recorded request, for routing. */
export const routeOf = (request: RecordedRequest): { path: string; query: URLSearchParams } => {
  const url = new URL(request.url)
  return { path: url.pathname, query: url.searchParams }
}

/** Xero's answer to the sender's read of named invoices: each with the type and status given. */
export const storedInvoices = (states: ReadonlyMap<string, { type: string; status: string }>, ids: string[]) => ({
  Invoices: ids.flatMap((id) => {
    const state = states.get(id)
    return state ? [{ InvoiceID: id, Type: state.type, Status: state.status }] : []
  }),
})
