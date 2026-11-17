// Where the family site's links go. Its words live in the `family` and
// `familyStart` catalogs.

import type { HelperKey } from './helper'

/** The sign-up page on this site. */
export const startPath = '/start'

/** The app's sign-in, told that this visitor belongs in a family. */
export const familySignInUrl = 'https://nessie.works/login?launch=sso&intent=family'

export const workSiteUrl = 'https://nessie.works'
export const privacyUrl = 'https://nessie.works/privacy'
export const termsUrl = 'https://nessie.works/terms'

/** The helpers the landing page introduces, in reading order. */
export const helperOrder: readonly HelperKey[] = [
  'nessie', 'digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip',
]

export type HelpTopic = 'homework' | 'shopping' | 'calendar' | 'paperwork' | 'chat'

export const helpTopics: readonly HelpTopic[] = ['homework', 'shopping', 'calendar', 'paperwork', 'chat']

export type FamilyStartAnswers = {
  name: string
  adults: number
  children: number
  help: readonly HelpTopic[]
}

/**
 * The sign-in address carrying what the visitor said about their family. The
 * app keeps the answers across the sign-in and opens family setup with them.
 */
export const familySignUpUrl = ({ adults, children, help, name }: FamilyStartAnswers): string => {
  const url = new URL(familySignInUrl)
  const trimmed = name.trim()
  if (trimmed) url.searchParams.set('family', trimmed)
  url.searchParams.set('adults', String(adults))
  url.searchParams.set('children', String(children))
  if (help.length) url.searchParams.set('help', help.join(','))
  return url.toString()
}
