import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useMyBrowserLogins } from '../../../facades/browser-cloud/hooks'
import { SectionLabel } from '../../primitives/SectionLabel'

const formatDate = (iso: string, locale: string): string =>
  new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * Every sign-in this person performed, across agents.
 *
 * Revoking "I signed that agent into my Google" should never mean hunting
 * through agents to find which one, so the list is keyed by the act rather
 * than by the agent, and each row links to the agent that holds it.
 */
export const MyBrowserLoginsPanel = () => {
  const { t, i18n } = useTranslation('browserCloud')
  const logins = useMyBrowserLogins()
  const rows = logins.data?.logins ?? []
  if (logins.isLoading || rows.length === 0) return null

  return (
    <section className="admin-card p-4">
      <SectionLabel>{t('agent.lastState')}</SectionLabel>
      <p className="mt-2 text-sm text-[color:var(--tx2)]">
        {t('agent.loginsDescription')}
      </p>
      <ul className="mt-3 grid gap-2">
        {rows.map((login) => (
          <li
            className="flex items-baseline justify-between gap-3 border-b border-[color:var(--sep)] pb-2 last:border-0 last:pb-0"
            key={login.id}
          >
            <span className="min-w-0 text-sm text-[color:var(--tx)]">
              {login.serviceHint}
              <Link
                className="ml-2 text-[color:var(--lnk)] hover:underline"
                to={`/admin/agents/${login.agentId}`}
              >
                {login.agentName}
              </Link>
            </span>
            <span className="text-xs text-[color:var(--tx3)]">{formatDate(login.createdAt, i18n.language)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
