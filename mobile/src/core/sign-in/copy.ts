import type { NativeLocale } from '../../i18n/native'
import { fill } from '../navigation/copy'
import type { SignInProblem } from './problems'

import cs from './locales/cs.json'
import de from './locales/de.json'
import enGB from './locales/en-GB.json'
import enUS from './locales/en-US.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import it from './locales/it.json'

/** Words for signing in, teams and what can be created, taken from the web app's own catalogues. */
export type SignInCopy = typeof enGB

const CATALOGUES: Record<NativeLocale, SignInCopy> = { 'en-GB': enGB, 'en-US': enUS, cs, de, es, fr, it }

export const signInCopy = (locale: NativeLocale): SignInCopy => CATALOGUES[locale]

export const problemText = (copy: SignInCopy, { reason, minutes = 1 }: SignInProblem): string =>
  fill(copy.reasons[reason], { minutes })
