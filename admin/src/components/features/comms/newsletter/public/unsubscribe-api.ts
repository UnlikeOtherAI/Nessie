import {
  NEWSLETTER_PUBLIC_PATHS,
  NewsletterPublicUnsubscribeSchema,
  createApiResponseSchema,
  type NewsletterPublicUnsubscribe,
  type NewsletterPublicUnsubscribeRequest,
} from '@nessie/schemas'

import { getBaseUrl } from '../../../../../lib/api-client'

/**
 * The unsubscribe page's three calls (docs/standards/newsletter.md → "Public
 * addresses"). The reader is a recipient, not a signed-in person: there is no
 * session and no client, only the token in the address, so these are plain
 * requests that carry nothing else.
 */

/** The link does not name a recipient: the token did not verify. Nothing more is known, by design. */
export class UnsubscribeLinkInvalid extends Error {}

const Envelope = createApiResponseSchema(NewsletterPublicUnsubscribeSchema)

const address = (token: string, tail = ''): string =>
  `${getBaseUrl()}${NEWSLETTER_PUBLIC_PATHS.unsubscribeApi(encodeURIComponent(token))}${tail}`

const refuse = (response: Response): never => {
  if (response.status === 404) throw new UnsubscribeLinkInvalid()
  throw new Error(`Unsubscribe request failed: ${response.status}`)
}

/** Where this address stands: who it is, whose newsletter, and whether it still arrives. */
export const readUnsubscribe = async (token: string): Promise<NewsletterPublicUnsubscribe> => {
  const response = await fetch(address(token), { credentials: 'omit' })
  if (!response.ok) refuse(response)
  return Envelope.parse(await response.json()).data
}

const post = async (token: string, tail: string, body: unknown): Promise<NewsletterPublicUnsubscribe> => {
  const response = await fetch(address(token, tail), {
    body: JSON.stringify(body), credentials: 'omit', headers: { 'content-type': 'application/json' }, method: 'POST',
  })
  if (!response.ok) refuse(response)
  // What the page then shows is what the server holds, read back rather than assumed.
  return readUnsubscribe(token)
}

export const unsubscribe = (token: string, request: NewsletterPublicUnsubscribeRequest) => post(token, '', request)

export const resubscribe = (token: string) => post(token, '/resubscribe', {})
