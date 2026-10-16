import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdatePreferences } from '../facades/auth/hooks'
import { DEFAULT_LANGUAGE, isLanguage, type Language } from '../i18n/languages'
import { LANGUAGE_STORAGE_KEY, prepareLanguage } from '../i18n/i18n'
import { clearPendingLanguage, readPendingLanguage, writePendingLanguage } from '../i18n/locale-cookie'
import { publishNativeLanguage } from '../lib/native-shell'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { useAuthSession } from './AuthSessionProvider'
import { useTeamContentContext } from './useTeamContentContext'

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
  const contentContext = useTeamContentContext()
  const { mutate: updatePreferences } = useUpdatePreferences()
  const { i18n: activeI18n } = useTranslation()
  const savedLanguage = me?.user.preferences?.language
  const language = isLanguage(activeI18n.language) ? activeI18n.language : DEFAULT_LANGUAGE
  const selectionRevision = useRef(0)
  const languageLoadRevision = useRef(0)
  const pendingLanguage = useRef<Language | null>(null)
  const pendingCommit = useRef<string | null>(null)
  const pendingFailures = useRef(0)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [retryRevision, setRetryRevision] = useState(0)
  const mounted = useRef(true)

  const applyLanguage = useCallback(async (next: Language): Promise<boolean> => {
    const revision = ++languageLoadRevision.current
    await prepareLanguage(next)
    if (!mounted.current || !isCurrentTeamContent(contentContext)
      || revision !== languageLoadRevision.current) return false
    await activeI18n.changeLanguage(next)
    if (!mounted.current || !isCurrentTeamContent(contentContext)
      || revision !== languageLoadRevision.current) return false
    storeLanguage(next)
    return true
  }, [activeI18n, contentContext])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      languageLoadRevision.current += 1
      selectionRevision.current += 1
      pendingLanguage.current = null
      pendingCommit.current = null
      pendingFailures.current = 0
      if (retryTimer.current) clearTimeout(retryTimer.current)
      retryTimer.current = null
    }
  }, [contentContext])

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
      // An unavailable chunk leaves the already usable language in place.
      void applyLanguage(accountLanguage).catch(() => undefined)
    }
  }, [activeI18n, applyLanguage, language, me, savedLanguage])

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

    const finish = (): void => {
      if (!mounted.current || !isCurrentTeamContent(contentContext)) return
      if (readPendingLanguage() === staged) clearPendingLanguage()
      if (pendingLanguage.current === staged) pendingLanguage.current = null
      pendingFailures.current = 0
    }
    const retry = (): void => {
      if (!mounted.current || !isCurrentTeamContent(contentContext)) return
      if (pendingCommit.current !== commitKey) return
      pendingCommit.current = null
      if (readPendingLanguage() !== staged || retryTimer.current) return
      const delay = Math.min(30_000, 5_000 * 2 ** Math.min(pendingFailures.current++, 3))
      retryTimer.current = setTimeout(() => {
        retryTimer.current = null
        setRetryRevision((revision) => revision + 1)
      }, delay)
    }
    void applyLanguage(staged).then((applied) => {
      if (!applied) return
      if (me.auth.providerType === 'uoa') {
        void setUoaLocale(staged).then(finish).catch(retry)
      } else {
        updatePreferences({ language: staged }, { onSuccess: finish, onError: retry })
      }
    }).catch(retry)
  }, [applyLanguage, contentContext, me, retryRevision, setUoaLocale, updatePreferences])

  const setLanguage = useCallback((next: Language) => {
    // Selecting the currently displayed language before sign-in is still an
    // explicit preference: stage it even if the first-paint hint matched.
    const revision = ++selectionRevision.current
    if (next === language) {
      languageLoadRevision.current += 1
      pendingLanguage.current = null
      if (!me) writePendingLanguage(next)
      return
    }
    const previous = language
    const isUoaSession = me?.auth.providerType === 'uoa'
    pendingLanguage.current = me ? next : null
    const rollback = (): void => {
      if (!mounted.current || !isCurrentTeamContent(contentContext) || selectionRevision.current !== revision) return
      pendingLanguage.current = null
      void applyLanguage(previous).catch(() => undefined)
    }
    void applyLanguage(next).then((applied) => {
      if (!applied || !isCurrentTeamContent(contentContext) || selectionRevision.current !== revision) return
      if (!me) {
        writePendingLanguage(next)
      } else {
        clearPendingLanguage()
        if (isUoaSession) void setUoaLocale(next).catch(rollback)
        else updatePreferences({ language: next }, { onError: rollback })
      }
    }).catch(rollback)
  }, [applyLanguage, contentContext, language, me, setUoaLocale, updatePreferences])

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage])
  return <LocalizationContext.Provider value={value}>{children}</LocalizationContext.Provider>
}

export const useLocalization = (): LocalizationValue => {
  const context = useContext(LocalizationContext)
  if (!context) throw new Error('useLocalization must be used within LocalizationProvider')
  return context
}
