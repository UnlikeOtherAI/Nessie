import type { NativeLocale } from '../../i18n/native'
import { fill } from '../navigation/copy'
import type { SignInProblem } from './problems'
import type enGB from './locales/en-GB.json'

/** Words for signing in, teams and what can be created, taken from the web app's own catalogues. */
export type SignInCopy = typeof enGB

const LOADERS: Record<NativeLocale, () => SignInCopy> = {
  'en-GB': () => require('./locales/en-GB.json') as SignInCopy,
  'en-US': () => require('./locales/en-US.json') as SignInCopy,
  cs: () => require('./locales/cs.json') as SignInCopy,
  de: () => require('./locales/de.json') as SignInCopy,
  es: () => require('./locales/es.json') as SignInCopy,
  fr: () => require('./locales/fr.json') as SignInCopy,
  it: () => require('./locales/it.json') as SignInCopy,
}

export const signInCopy = (locale: NativeLocale): SignInCopy => LOADERS[locale]()

export const problemText = (copy: SignInCopy, { reason, minutes = 1 }: SignInProblem): string =>
  fill(copy.reasons[reason], { minutes })
