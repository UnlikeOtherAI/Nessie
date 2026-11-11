import { createContext, useContext, type ReactNode } from 'react'

import { DEFAULT_LOCALE, localeFor, type Locale, type LocaleCode } from './locales'

const LocaleContext = createContext<Locale>(localeFor(DEFAULT_LOCALE))

/**
 * The page being read, as the English path every language shares — `/sales`,
 * not `/de/vertrieb`. The language picker and the automatic language selection send a
 * reader to the same page in another language through it; `null` on a page
 * that does not exist in any.
 */
const CanonicalPathContext = createContext<string | null>(null)

export const LocaleProvider = ({ children, code }: { children: ReactNode; code: LocaleCode }) => (
  <LocaleContext.Provider value={localeFor(code)}>{children}</LocaleContext.Provider>
)

export const CanonicalPath = ({ children, path }: { children: ReactNode; path: string | null }) => (
  <CanonicalPathContext.Provider value={path}>{children}</CanonicalPathContext.Provider>
)

export const useLocale = (): Locale => useContext(LocaleContext)

export const useCopyLocale = (): LocaleCode => useContext(LocaleContext).code

export const useCanonicalPath = (): string | null => useContext(CanonicalPathContext)
