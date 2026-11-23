// Where the family site's links go. Its words live in the `family` and
// `familyStart` catalogs.

import type { HelperKey } from './helper'

/** The sign-up page on this site. */
export const startPath = '/start'

/** How the family app works, for a parent who has never seen it. */
export const helpPath = '/help'

/**
 * The family app, on this site's own host: the website is the root of
 * family.nessie.works and the app is this folder of it. Never translated.
 */
export const appPath = '/app'

/** The app's sign-in, told that this visitor belongs in a family. */
export const familySignInUrl = `${appPath}/login?launch=sso&intent=family`

export const workSiteUrl = 'https://nessie.works'
export const privacyUrl = 'https://nessie.works/privacy'
export const termsUrl = 'https://nessie.works/terms'

/** The helpers the landing page introduces, in reading order. */
export const helperOrder: readonly HelperKey[] = [
  'nessie', 'digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip', 'atlas',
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
export const familySignUpUrl = ({ adults, children, help, name }: FamilyStartAnswers, origin: string): string => {
  const url = new URL(familySignInUrl, origin)
  const trimmed = name.trim()
  if (trimmed) url.searchParams.set('family', trimmed)
  url.searchParams.set('adults', String(adults))
  url.searchParams.set('children', String(children))
  if (help.length) url.searchParams.set('help', help.join(','))
  return url.toString()
}
