import {
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  NewsletterSignupFormPublicSchema,
  createApiResponseSchema,
  type NewsletterSignupFormPublic,
} from '@nessie/schemas'

import { getBaseUrl } from '../../../../../lib/api-client'

/**
 * The hosted signup page's one read: the form as the world sees it. The
 * visitor is nobody to Nessie — no session, no client — so this is a plain
 * request that carries nothing else.
 */

/** The address names no form: it was deleted, or never was. Nothing more is known, by design. */
export class SignupFormMissing extends Error {}

const Envelope = createApiResponseSchema(NewsletterSignupFormPublicSchema)

export const readPublicSignupForm = async (formId: string): Promise<NewsletterSignupFormPublic> => {
  const response = await fetch(`${getBaseUrl()}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.form(encodeURIComponent(formId))}`,
    { credentials: 'omit' })
  if (response.status === 404) throw new SignupFormMissing()
  if (!response.ok) throw new Error(`Signup form request failed: ${response.status}`)
  return Envelope.parse(await response.json()).data
}
