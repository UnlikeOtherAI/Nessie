import { useTranslation } from 'react-i18next'

import { useMyBrowserLogins } from '../../../facades/browser-cloud/hooks'
import { SectionLabel } from '../../primitives/SectionLabel'

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * Every sign-in this person made in this team's browsers.
 *
 * Revoking "I signed into my Google" should never mean hunting through agents:
 * a login lives in the person's own personal session or in the team session,
 * never in an agent, so each row says which of the two holds it.
 */
export const MyBrowserLoginsPanel = () => {
  const { t } = useTranslation('browserCloud')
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
              <span className="ml-2 text-[color:var(--tx3)]">
                {t(login.session === 'team' ? 'agent.loginTeam' : 'agent.loginPersonal')}
              </span>
            </span>
            <span className="text-xs text-[color:var(--tx3)]">{formatDate(login.createdAt)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
