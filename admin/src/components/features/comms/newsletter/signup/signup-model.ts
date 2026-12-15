import {
  NEWSLETTER_SIGNUP_WORDS,
  type NewsletterChallengeSettings,
  type NewsletterSignup,
  type NewsletterSignupCounts,
  type NewsletterSignupFilter,
  type NewsletterSignupForm,
  type NewsletterSignupFormPublic,
  type NewsletterSignupState,
  type UiLanguage,
} from '@nessie/schemas'

import type { PillTone } from '../../../../primitives/Pill'
import { publicFormOrigins, sortPublicForms, toPublicFormView } from '../../public-forms/public-form-model'

/** One form's page: what it asks, how it goes on a site, who came in through it. */
export const signupFormPath = (id: string): string => `/comms/newsletter/forms/${encodeURIComponent(id)}`

/** The Newsletter home's Signup forms tab. */
export const SIGNUP_FORMS_PATH = '/comms/newsletter?tab=forms'

/** The door a contact list's page offers: a new form for this list. */
export const signupFormForListPath = (listId: string): string =>
  `${SIGNUP_FORMS_PATH}&newForm=1&list=${encodeURIComponent(listId)}`

export const signupOrigins = publicFormOrigins

export const publicFormView = (
  form: NewsletterSignupForm,
  provider: NewsletterChallengeSettings | null = null,
): NewsletterSignupFormPublic => toPublicFormView(form, provider)

export const SIGNUP_STATE_TONE: Record<NewsletterSignupState, PillTone> = {
  added: 'success', blocked: 'danger', confirmed: 'info', expired: 'muted', pending: 'outline',
}

/** The whole form's count per Signups filter, which the strip shows while the table holds one page. */
export const signupFilterCounts = (counts: NewsletterSignupCounts): Record<NewsletterSignupFilter, number> => ({
  added: counts.added,
  all: counts.added + counts.blocked + counts.confirmed + counts.pending,
  blocked: counts.blocked,
  confirmed: counts.confirmed,
  pending: counts.pending,
})

/** How a person is named in a list: by what they typed into the name fields, else by their address. */
export const signupName = (signup: Pick<NewsletterSignup, 'email' | 'name'>): string => signup.name || signup.email

export const sortForms = sortPublicForms

/** The fixed words a form falls back on, so a blank setting shows what people will actually read. */
export const signupDefaultWords = (language: UiLanguage) => NEWSLETTER_SIGNUP_WORDS[language]

/** A tag for a new field: the property's key in capitals, unique among the fields already there. */
export const signupTagFor = (propertyKey: string, taken: ReadonlySet<string>): string => {
  const base = propertyKey.toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^[^A-Z]+/, '').slice(0, 20) || 'FIELD'
  if (!taken.has(base)) return base
  for (let n = 2; n < 100; n += 1) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`
  return `${base}_X`
}
