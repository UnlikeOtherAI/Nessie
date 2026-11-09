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

/**
 * The language a subtree's words are read in, when it differs from the
 * page's. The docs and the Solutions articles are written in English only
 * (`english-only.json`); under `/cs` they keep the Czech header, footer and
 * addresses, and their own words — demos included — come from British English.
 */
const CopyLocaleContext = createContext<LocaleCode | null>(null)

/** Everything inside reads British English copy; links keep the reader's language. */
export const EnglishCopy = ({ children }: { children: ReactNode }) => (
  <CopyLocaleContext.Provider value={DEFAULT_LOCALE}>{children}</CopyLocaleContext.Provider>
)

export const useLocale = (): Locale => useContext(LocaleContext)

/** The language `useCopy` reads: the page's, unless an `EnglishCopy` says otherwise. */
export const useCopyLocale = (): LocaleCode => {
  const page = useContext(LocaleContext)
  return useContext(CopyLocaleContext) ?? page.code
}

export const useCanonicalPath = (): string | null => useContext(CanonicalPathContext)
