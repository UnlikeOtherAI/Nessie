import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import {
  useDeepCrmReadiness,
  useSessionTeamName,
  useSyncDeepCrm,
} from '../../../facades/integrations/deep-crm-hooks'
import { formatRelativeTime } from '../../../i18n/formatters'
import { FormError } from '../../shared/FormActions'
import {
  crmSettingsReadinessCopy,
  readinessCopy,
  syncFailureCopy,
  type DeepCrmTeamControl,
} from './deep-crm-readiness-copy'

/**
 * DeepCRM for this team, on its `/admin/apps/deep-crm` hero
 * (docs/plans/2026-09-28-deepcrm-agent-tools/team-enablement.md → "The app
 * page"): where it stands, and for a team owner or admin the repair there is
 * to make — read DeepCRM's tools again (Refresh), or read them as themselves
 * and keep them current as themselves (Sync as me).
 *
 * There is no switch. The team's CRM choice in Clients › CRM settings is the
 * one act that turns DeepCRM on for its agents, so a team that has not chosen
 * it is sent there. Neither action removes anything an agent holds except
 * what DeepCRM itself retired, so neither asks for confirmation.
 */
export const DeepCrmTeamControls = ({ surface = 'app' }: {
  /**
   * `crm_settings` is the line under a saved DeepCRM choice in Clients › CRM
   * settings: the same verdict and the same Sync as me, said from there.
   */
  surface?: 'app' | 'crm_settings'
}) => {
  const { t } = useTranslation('deepCrm')
  const { i18n } = useTranslation()
  const read = useDeepCrmReadiness()
  const teamName = useSessionTeamName()
  const sync = useSyncDeepCrm()
  const location = useLocation()
  const [failure, setFailure] = useState<string | null>(null)

  if (read.readiness === null) {
    if (read.isError) {
      return (
        <div className="flex max-w-2xl flex-col items-start gap-2" data-testid="deep-crm-team-controls">
          <p className="text-sm text-[color:var(--tx2)]">{t('team.unread')}</p>
          <button className="admin-button admin-button-secondary" onClick={read.retry} type="button">
            {t('team.retry')}
          </button>
        </div>
      )
    }
    return null
  }

  const readiness = read.readiness
  const context = {
    agentsTabHref: `${location.pathname}?tab=agents`,
    formatTime: (iso: string) => formatRelativeTime(iso, i18n.language),
    teamName,
  }
  const copy = surface === 'app'
    ? readinessCopy(readiness, context)
    : crmSettingsReadinessCopy(readiness, context)
  if (!copy) return null
  const press = (control: DeepCrmTeamControl) => {
    setFailure(null)
    sync.mutate({ adoptIdentity: control === 'sync_as_me' }, {
      onError: (error) => setFailure(syncFailureCopy(error)),
    })
  }
  const { link } = copy

  return (
    <div
      className="flex max-w-2xl flex-col gap-3"
      data-state={readiness.state}
      data-surface={surface}
      data-testid="deep-crm-team-controls"
    >
      <p className="text-sm leading-6 text-[color:var(--tx2)]">
        {/* On the app page the line leads with where DeepCRM stands; under
            the Clients choice it is a sentence among the form's own. */}
        {surface === 'app'
          ? <strong className="font-semibold text-[color:var(--tx)]">{copy.headline}</strong>
          : copy.headline}
        {copy.detail ? ` ${copy.detail}` : null}
      </p>
      {copy.controls.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {copy.controls.map((control) => (
            <button
              className={[
                'admin-button w-full sm:w-auto',
                // The Clients page's primary is Save CRM choice; this repair sits beside it.
                control === 'sync_as_me' && surface === 'app' ? 'admin-button-primary' : 'admin-button-secondary',
              ].join(' ')}
              data-control={control}
              data-testid="deep-crm-team-control"
              disabled={sync.isPending}
              key={control}
              onClick={() => press(control)}
              type="button"
            >
              {sync.isPending && sync.variables?.adoptIdentity === (control === 'sync_as_me')
                ? t('team.reading')
                : t(control === 'sync_as_me' ? 'team.syncAsMe' : 'team.refresh')}
            </button>
          ))}
        </div>
      ) : null}
      {copy.note ? <p className="text-xs text-[color:var(--tx3)]">{copy.note}</p> : null}
      {link ? (
        <Link
          className="text-sm text-[color:var(--lnk)] hover:underline"
          data-testid="deep-crm-team-link"
          replace={link.href.startsWith(location.pathname)}
          to={link.href}
        >
          {link.label}
        </Link>
      ) : null}
      <FormError>{failure}</FormError>
    </div>
  )
}
