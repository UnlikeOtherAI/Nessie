import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type PropsWithChildren } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdatePreferences } from '../facades/auth/hooks'
import { DEFAULT_LANGUAGE, isLanguage, type Language } from '../i18n/languages'
import i18n, { LANGUAGE_STORAGE_KEY } from '../i18n/i18n'
import { clearPendingLanguage, readPendingLanguage, writePendingLanguage } from '../i18n/locale-cookie'
import { publishNativeLanguage } from '../lib/native-shell'
import { useAuthSession } from './AuthSessionProvider'

type LocalizationValue = { language: Language; setLanguage: (language: Language) => void }
const LocalizationContext = createContext<LocalizationValue | null>(null)

const storeLanguage = (language: Language): void => {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    // Language still applies for this session when storage is unavailable.
  }
}

export const LocalizationProvider = ({ children }: PropsWithChildren) => {
  const { me, setUoaLocale } = useAuthSession()
  const { mutate: updatePreferences } = useUpdatePreferences()
  const { i18n: activeI18n } = useTranslation()
  const savedLanguage = me?.user.preferences?.language
  const language = isLanguage(activeI18n.language) ? activeI18n.language : DEFAULT_LANGUAGE
  const selectionRevision = useRef(0)
  const pendingLanguage = useRef<Language | null>(null)
  const pendingCommit = useRef<string | null>(null)

  useEffect(() => {
    document.documentElement.lang = language
    publishNativeLanguage(language)
  }, [language])

  useEffect(() => {
    if (!me) return
    if (readPendingLanguage()) return
    if (pendingLanguage.current && savedLanguage !== pendingLanguage.current) return
    if (pendingLanguage.current === savedLanguage) pendingLanguage.current = null
    const accountLanguage = isLanguage(savedLanguage) ? savedLanguage : DEFAULT_LANGUAGE
    if (activeI18n.language !== accountLanguage) {
      void activeI18n.changeLanguage(accountLanguage)
      storeLanguage(accountLanguage)
    }
  }, [activeI18n, me, savedLanguage])

  useEffect(() => {
    if (!me) {
      pendingCommit.current = null
      return
    }
    const staged = readPendingLanguage()
    if (!staged) return
    const commitKey = `${me.user.id}:${staged}`
    if (pendingCommit.current === commitKey) return
    pendingCommit.current = commitKey
    pendingLanguage.current = staged
    storeLanguage(staged)
    if (activeI18n.language !== staged) void activeI18n.changeLanguage(staged)

    const finish = (): void => {
      if (readPendingLanguage() === staged) clearPendingLanguage()
      pendingLanguage.current = null
    }
    if (me.auth.providerType === 'uoa') {
      void setUoaLocale(staged).then(finish).catch(() => undefined)
    } else {
      updatePreferences({ language: staged }, { onSuccess: finish })
    }
  }, [activeI18n, me, setUoaLocale, updatePreferences])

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
  return <LocalizationContext.Provider value={value}>{children}</LocalizationContext.Provider>
}

export const useLocalization = (): LocalizationValue => {
  const context = useContext(LocalizationContext)
  if (!context) throw new Error('useLocalization must be used within LocalizationProvider')
  return context
}
