import { fetch as expoFetch } from 'expo/fetch'
import { chatApiOrigin } from '../api-origin'
import { bearerIn, latestBearer, readyBearer, renewBearer } from './bearer'
import { HostEvent } from './events'
import { encodeForm, HostBlob, HostFormData, objectAt } from './files'
import { guardedFetch, isApiAddress, type GuardedResponse } from './guarded-fetch'
import { hostOrigin } from './location'

type HostRequestInit = Omit<RequestInit, 'body'> & { body?: BodyInit | HostBlob | HostFormData | null }
type Bytes = Uint8Array<ArrayBuffer>

/** The bytes and the content type that go with a body only this scope knows. */
const encodeBody = (body: HostRequestInit['body']): { body: BodyInit | null; contentType?: string } => {
  if (body instanceof HostFormData) {
    const { bytes, contentType } = encodeForm(body)
    return { body: bytes as Bytes, contentType }
  }
  if (body instanceof HostBlob) return { body: body.content as Bytes, contentType: body.type || undefined }
  return { body: body ?? null }
}

/** The only server that may see the bearer. A dev server on the local network answers `/api` itself. */
const apiOrigin = chatApiOrigin ?? hostOrigin

const absolute = (input: string | URL): string => new URL(String(input), hostOrigin).href

/** A browser reports a cancelled request as an `AbortError`, and callers tell a cancel from a failure by it. */
const cancelled = (signal: AbortSignal | null | undefined): unknown =>
  signal?.aborted ? signal.reason ?? new DOMException('The operation was aborted.', 'AbortError') : null

/**
 * Expo's fetch, which streams a response body. React Native's own does not. It sends the bearer the caller
 * put in the header, moves to a newer one of the same session, and asks for one renewal when it is refused.
 */
export async function hostFetch(input: string | URL, init: HostRequestInit = {}): Promise<Response> {
  const held = objectAt(String(input))
  if (held) return objectResponse(held)
  const { body, contentType } = encodeBody(init.body)
  const headers = new Headers(init.headers)
  if (contentType && !headers.has('content-type')) headers.set('content-type', contentType)
  const send = async (): Promise<GuardedResponse> => {
    try {
      const sent = await guardedFetch(expoFetch, apiOrigin, absolute(input), {
        body, headers, method: init.method, redirect: init.redirect, signal: init.signal ?? undefined,
      })
      return { ...sent, response: withBlob(sent.response) }
    } catch (error) {
      throw cancelled(init.signal) ?? error
    }
  }
  const given = bearerIn(headers.get('authorization'))
  if (!given) return (await send()).response
  const sent = latestBearer(given)
  headers.set('authorization', `Bearer ${sent}`)
  const { carried, response } = await send()
  // Another server's refusal says nothing about this session.
  if (response.status !== 401 || !carried) return response
  const renewed = await renewBearer(sent)
  if (!renewed || renewed === sent || init.signal?.aborted) return response
  await response.arrayBuffer()
  headers.set('authorization', `Bearer ${renewed}`)
  return (await send()).response
}

/** Expo's own `blob()` builds a React Native Blob from bytes, which React Native refuses. */
const withBlob = (response: Response): Response => Object.defineProperty(response, 'blob', {
  value: async () => new HostBlob([await response.arrayBuffer()], { type: response.headers.get('content-type') ?? '' }),
})

const objectResponse = (blob: HostBlob): Response => {
  const response = new Response(null, { status: 200, headers: { 'content-type': blob.type } })
  return Object.defineProperties(response, {
    blob: { value: async () => blob },
    arrayBuffer: { value: () => blob.arrayBuffer() },
    text: { value: () => blob.text() },
  })
}

/**
 * React Native's request, which reports upload progress. It cannot be sent twice, so the bearer is checked first.
 * It follows redirects in native code: iOS sends the next server none of these headers, and OkHttp drops
 * `Authorization` when the scheme, host or port changes.
 */
export class HostXMLHttpRequest extends XMLHttpRequest {
  private authorization: string | null = null
  private toApi = false
  private preparing = false

  override open(method: string, url: string | URL): void {
    this.authorization = null
    this.preparing = false
    const address = absolute(url)
    this.toApi = isApiAddress(address, apiOrigin)
    super.open(method, address, true)
    this.withCredentials = false
  }

  override setRequestHeader(name: string, value: string): void {
    if (name.toLowerCase() === 'authorization') this.authorization = value
    else super.setRequestHeader(name, value)
  }

  override send(body?: XMLHttpRequestBodyInit | Document | null | HostFormData | HostBlob): void {
    const encoded = encodeBody(body as HostRequestInit['body'])
    if (encoded.contentType) super.setRequestHeader('content-type', encoded.contentType)
    this.preparing = true
    void this.authorize().then(() => {
      if (!this.preparing) return
      this.preparing = false
      super.send(encoded.body as XMLHttpRequestBodyInit | null)
    })
  }

  override abort(): void {
    if (!this.preparing) {
      super.abort()
      return
    }
    // Nothing was sent yet, so React Native would report nothing.
    this.preparing = false
    this.onabort?.call(this, new HostEvent('abort') as unknown as ProgressEvent)
  }

  private async authorize(): Promise<void> {
    if (!this.authorization || !this.toApi) return
    const given = bearerIn(this.authorization)
    // A renewal that fails for want of a network leaves the upload to report the same failure itself.
    const bearer = given ? await readyBearer(given).catch(() => given) : null
    super.setRequestHeader('authorization', bearer ? `Bearer ${bearer}` : this.authorization)
  }
}
