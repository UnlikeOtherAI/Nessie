import type {
  NewsletterChallengeSettings,
  NewsletterSender,
  NewsletterSignupFormStyle,
  NewsletterSignupOrigins,
  UiLanguage,
} from '@nessie/schemas'

import { getBaseUrl } from '../../../../lib/api-client'
import { sharedBrowserOrigin } from '../../../../lib/team-path'

/**
 * The two public origins a snippet names, as this admin reaches them: the API
 * the browser talks to, and this page's own origin for the hosted pages.
 */
export const publicFormOrigins = (): NewsletterSignupOrigins => {
  const admin = sharedBrowserOrigin() ?? window.location.origin
  const api = new URL(getBaseUrl() || '/', admin).origin
  return { admin, api }
}

type PublicFormSource<TField extends { propertyKey?: unknown }> = {
  blocked: unknown
  buttonLabel: string
  challenge: boolean
  description: string
  fields: readonly TField[]
  id: string
  language: UiLanguage
  style: NewsletterSignupFormStyle
  successMessage: string
  title: string
}

/** The form as the world sees it, drawn from the team's view of it and its challenge provider, if any. */
export const toPublicFormView = <TField extends { propertyKey?: unknown }>(
  form: PublicFormSource<TField>,
  provider: NewsletterChallengeSettings | null = null,
) => ({
  accepting: form.blocked === null,
  brandName: form.title,
  buttonLabel: form.buttonLabel,
  challenge: form.challenge && provider ? { provider: provider.provider, siteKey: provider.siteKey } : null,
  description: form.description,
  fields: form.fields.map(({ propertyKey: _propertyKey, ...field }) => field),
  id: form.id,
  language: form.language,
  style: form.style,
  successMessage: form.successMessage,
  title: form.title,
})

/** Newest first. */
export const sortPublicForms = <T extends { createdAt: string; id: string }>(forms: readonly T[]): T[] =>
  [...forms].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))

/** Move an item up or down by one slot; returns null when out of bounds. */
export const moveListItem = <T>(items: readonly T[], index: number, by: -1 | 1): T[] | null => {
  const target = index + by
  if (target < 0 || target >= items.length) return null
  const next = [...items]
  const [moved] = next.splice(index, 1)
  if (moved !== undefined) next.splice(target, 0, moved)
  return next
}

export const senderDisplayLabel = (sender: NewsletterSender): string =>
  (sender.label && sender.label !== sender.address ? `${sender.label} ‹${sender.address}›` : sender.address)
