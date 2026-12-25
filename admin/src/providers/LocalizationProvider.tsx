import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type PropsWithChildren, type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdatePreferences } from '../facades/auth/hooks'
import { DEFAULT_LANGUAGE, isLanguage, type Language } from '../i18n/languages'
import i18n, { LANGUAGE_STORAGE_KEY } from '../i18n/i18n'
import { clearPendingLanguage, readPendingLanguage, writePendingLanguage } from '../i18n/locale-cookie'
import { publishNativeLanguage } from '../lib/native-shell'
import { useAuthSession } from './AuthSessionProvider'

type LocalizationValue = { language: Language; setLanguage: (language: Language) => void }
/** Exported for the native app, which supplies these values itself (native-admin/host). */
export const LocalizationContext = createContext<LocalizationValue | null>(null)

const storeLanguage = (language: Language): void => {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    // Language still applies for this session when storage is unavailable.
  }
}

export const LocalizationProvider = ({ children, pending = null }: PropsWithChildren<{ pending?: ReactNode }>) => {
  const { me, setUoaLocale } = useAuthSession()
  const { mutate: updatePreferences } = useUpdatePreferences()
  const { i18n: activeI18n } = useTranslation()
  const savedLanguage = me?.user.preferences?.language
  const language = isLanguage(activeI18n.language) ? activeI18n.language : DEFAULT_LANGUAGE
  const selectionRevision = useRef(0)
  const pendingLanguage = useRef<Language | null>(null)
  const pendingCommit = useRef<string | null>(null)
  const pendingFailures = useRef(0)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [retryRevision, setRetryRevision] = useState(0)
  const scope = me?.user.id ?? 'signed-out'
  const intendedLanguage = me
    ? readPendingLanguage() ?? pendingLanguage.current ?? (isLanguage(savedLanguage) ? savedLanguage : language)
    : language
  const [paintedScope, setPaintedScope] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (language === intendedLanguage) setPaintedScope(scope)
  }, [language, intendedLanguage, scope])

  useEffect(() => () => {
    if (retryTimer.current) clearTimeout(retryTimer.current)
  }, [])

  useEffect(() => {
    document.documentElement.lang = language
    publishNativeLanguage(language)
  }, [language])

  useEffect(() => {
    if (!me) return
    if (readPendingLanguage()) return
    if (pendingLanguage.current && savedLanguage !== pendingLanguage.current) return
    if (pendingLanguage.current === savedLanguage) pendingLanguage.current = null
    // An account without a preference keeps the browser/GeoIP suggestion shown
    // on sign-in. Only an explicit choice is written to the account.
    const accountLanguage = isLanguage(savedLanguage) ? savedLanguage : language
    if (activeI18n.language !== accountLanguage) {
      void activeI18n.changeLanguage(accountLanguage)
      storeLanguage(accountLanguage)
    }
  }, [activeI18n, language, me, savedLanguage])

  useEffect(() => {
    if (!me) {
      pendingCommit.current = null
      return
    }
    const staged = readPendingLanguage()
    if (!staged) return
    const commitKey = `${me.user.id}:${staged}`
    if (pendingCommit.current === commitKey) return
    if (retryTimer.current) clearTimeout(retryTimer.current)
    retryTimer.current = null
    pendingCommit.current = commitKey
    pendingLanguage.current = staged
    storeLanguage(staged)
    if (activeI18n.language !== staged) void activeI18n.changeLanguage(staged)

    const finish = (): void => {
      if (readPendingLanguage() === staged) clearPendingLanguage()
      if (pendingLanguage.current === staged) pendingLanguage.current = null
      pendingFailures.current = 0
    }
    const retry = (): void => {
      if (pendingCommit.current !== commitKey) return
      pendingCommit.current = null
      if (readPendingLanguage() !== staged || retryTimer.current) return
      const delay = Math.min(30_000, 5_000 * 2 ** Math.min(pendingFailures.current++, 3))
      retryTimer.current = setTimeout(() => {
        retryTimer.current = null
        setRetryRevision((revision) => revision + 1)
      }, delay)
    }
    if (me.auth.providerType === 'uoa') {
      void setUoaLocale(staged).then(finish).catch(retry)
    } else {
      updatePreferences({ language: staged }, { onSuccess: finish, onError: retry })
    }
  }, [activeI18n, me, retryRevision, setUoaLocale, updatePreferences])

  const setLanguage = useCallback((next: Language) => {
    // Selecting the currently displayed language before sign-in is still an
    // explicit preference: stage it even if the first-paint hint matched.
    if (!me) writePendingLanguage(next)
    if (next === language) return
    const previous = language
    const revision = ++selectionRevision.current
    const isUoaSession = me?.auth.providerType === 'uoa'
    pendingLanguage.current = me ? next : null
    if (me) clearPendingLanguage()
    storeLanguage(next)
    void i18n.changeLanguage(next)
    if (me && isUoaSession) {
      void setUoaLocale(next).catch(() => {
        if (selectionRevision.current === revision) {
          pendingLanguage.current = null
          storeLanguage(previous)
          void i18n.changeLanguage(previous)
        }
      })
    } else if (me) {
      updatePreferences({ language: next }, {
        onError: () => {
          if (selectionRevision.current !== revision) return
          pendingLanguage.current = null
          storeLanguage(previous)
          void i18n.changeLanguage(previous)
        },
      })
    }
  }, [language, me, setUoaLocale, updatePreferences])

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage])
  return <LocalizationContext.Provider value={value}>
    {paintedScope === scope || language === intendedLanguage ? children : pending}
  </LocalizationContext.Provider>
}

export const useLocalization = (): LocalizationValue => {
  const context = useContext(LocalizationContext)
  if (!context) throw new Error('useLocalization must be used within LocalizationProvider')
  return context
}
