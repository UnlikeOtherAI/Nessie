import { Navigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { readPendingExternalAuth } from '../lib/pkce'
import { readTenantReturn } from '../lib/tenant-return'
import { TeamOpeningCard } from '../components/primitives/TeamOpeningCard'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import {
  hasWebExternalAuthCallback,
  WEB_EXTERNAL_AUTH_LANDING_PATH,
} from '../lib/external-auth-callback'

export const ExternalAuthCompletionPage = () => {
  const { t } = useTranslation('auth')
  const { t: shell } = useTranslation('shell')
  const location = useLocation()
  const session = useOptionalAuthSession()
  const [targetTeam] = useState(() => readPendingExternalAuth()?.targetTeam)
  const [openingTeam] = useState(() => Boolean(targetTeam || readTenantReturn()))
  const target = targetTeam ? session?.me?.uoaTeams?.find((team) => team.organizationId === targetTeam.organizationId
    && team.teamId === targetTeam.teamId) : undefined
  if (!hasWebExternalAuthCallback(location.search)) {
    return <Navigate replace to={WEB_EXTERNAL_AUTH_LANDING_PATH} />
  }

  if (openingTeam) return <TeamOpeningCard name={target?.label} imageUrl={target?.avatarImageUrl}
    message={shell('tenantPortal.openingTeam')} />

  return (
    <main className="flex min-h-[100dvh] items-center justify-center px-6 py-12">
      <section
        aria-labelledby="external-auth-completion-title"
        className="glass-panel w-full max-w-lg rounded-[2rem] p-8 text-center md:p-10"
      >
        <p className="text-xs uppercase tracking-[0.3em] text-[var(--muted)]">
          {t('completion.secureSignIn')}
        </p>
        <h1
          className="mt-4 text-3xl font-semibold tracking-tight text-[color:var(--tx)]"
          id="external-auth-completion-title"
        >
          {t('completion.finishing')}
        </h1>
        <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
          {t('completion.verifying')}
        </p>
        <p
          aria-live="polite"
          className="mt-6 rounded-2xl border border-[var(--line)] bg-[color:var(--overlay)] px-4 py-3 text-sm text-[color:var(--tx)]"
          role="status"
        >
          {t('completion.connecting')}
        </p>
      </section>
    </main>
  )
}
