import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { reportPageNotFound } from '../lib/error-reporting-client'
import { useTranslation } from 'react-i18next'
import { isReactNativeWebView } from '../lib/native-shell'
import { RedirectRoute } from '../navigation/RedirectRoute'
import { useAuthSession } from '../providers/auth-session-context'
import { EntryHold } from '../providers/EntryStageProvider'

export const NotFoundPage = () => isReactNativeWebView() ? <MobileMissingPage /> : <MissingPage />

// A restored or notification URL can outlive its route. On a signed-out
// phone, let the ordinary Channels entry handle sign-in or local bootstrap.
const MobileMissingPage = () => {
  const { sessionState, startupSettled } = useAuthSession()
  if (sessionState === 'loading' || startupSettled === false) return <EntryHold wordless />
  return sessionState === 'authenticated' ? <MissingPage /> : <RedirectRoute to="/channels" />
}

const MissingPage = () => {
  const { pathname } = useLocation()
  useEffect(() => { reportPageNotFound() }, [pathname])
  const { t } = useTranslation('shell')
  return (
    <main
      className={[
        'flex min-h-screen items-center justify-center px-6 py-10',
      ].join(' ')}
    >
      <section
        className={[
          'admin-card flex w-full max-w-md flex-col items-center gap-4',
          'px-8 py-10 text-center',
        ].join(' ')}
      >
        <div className="text-xs font-semibold uppercase tracking-[0.3em] text-[color:var(--tx3)]">
          404
        </div>
        <h1 className="text-2xl font-semibold text-[color:var(--tx)]">{t('notFound.title')}</h1>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('notFound.description')}
        </p>
        <Link
          className="admin-button admin-button-primary mt-2"
          to="/channels"
        >
          {t('notFound.backToChannels')}
        </Link>
      </section>
    </main>
  )
}
