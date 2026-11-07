import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointServiceRecord } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { Pill } from '../../../primitives/Pill'
import { Switch } from '../../../primitives/Switch'
import { usePauseCommsEndpointService, useSetCommsEndpointService } from '../../../../facades/comms/services'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { useTeamBrowserSignInDoorway } from '../../../../providers/useDirectConversationNavigation'
import { draftFromRecord, checkServiceDraft } from './service-draft'
import { useServiceRefusal } from './service-refusal'

const hostOf = (origin: string): string => {
  try { return new URL(origin).host } catch { return origin }
}

/** What a service may use, in one short line. */
export const capabilitySummary = (t: TFunction<'comms'>, service: CommsEndpointServiceRecord): string => {
  const { capability } = service
  if (capability.kind === 'team_browser') {
    return t('services.capability.team_browser', { origins: capability.origins.map(hostOf).join(', ') })
  }
  if (capability.kind === 'connector') {
    return t('services.capability.connector', { count: capability.toolNames.length })
  }
  return t('services.capability.calendar', {
    calendar: capability.calendarId,
    operations: capability.operations.map((operation) => t(`services.operations.${operation}`)).join(', '),
  })
}

/**
 * One service on its channel: what it does and with what, whether it runs on
 * its own, today's use and the last failure, and whatever a person still has
 * to do for it — sign in, or take it over from someone who no longer manages
 * the channel. Turning it off is the switch; everything else is Edit.
 */
export const ServiceRow = ({ endpointId, onEdit, provider, service }: {
  endpointId: string
  onEdit: () => void
  provider: string
  service: CommsEndpointServiceRecord
}) => {
  const { t, i18n } = useTranslation('comms')
  const pause = usePauseCommsEndpointService(endpointId)
  const save = useSetCommsEndpointService(endpointId)
  const signIn = useTeamBrowserSignInDoorway()
  const refusal = useServiceRefusal()
  const [error, setError] = useState('')
  const busy = pause.isPending || save.isPending
  const run = async (action: () => Promise<unknown>) => {
    setError('')
    try { await action() } catch (cause) { setError(refusal(cause)) }
  }
  // Taking over is the same save, made by the person pressing it, so their authority stands behind it.
  const checked = checkServiceDraft(draftFromRecord(service), provider)
  const reauthorize = checked.ok
    ? () => void run(() => save.mutateAsync({ serviceId: service.id, input: checked.input })) : null
  const on = service.pausedAt === null
  const { lastFailure } = service
  return (
    <li className="space-y-1 py-3" data-service-id={service.id} data-testid="channel-service">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)]">{service.name}</span>
        {on ? null : <Pill size="sm" tone="muted" uppercase={false}>{t('services.paused')}</Pill>}
        <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
          aria-label={t('services.editNamed', { name: service.name })} onClick={onEdit} type="button">
          {t('services.edit')}
        </button>
        <Switch checked={on} disabled={busy} label={t('services.switchLabel', { name: service.name })}
          onChange={(next) => void run(() => pause.mutateAsync({ serviceId: service.id, paused: !next }))} />
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {[t(`services.effect.${service.effect}`), t(`services.approval.${service.approval}`),
          t(`services.identity.${service.identity}`)].join(' · ')}
      </p>
      <p className="text-xs text-[color:var(--tx3)] [overflow-wrap:anywhere]">{capabilitySummary(t, service)}</p>
      {service.todayCount > 0 || lastFailure ? (
        <p className="text-xs text-[color:var(--tx2)]">
          {[service.todayCount > 0 ? t('services.today', { count: service.todayCount }) : null,
            lastFailure ? t(`services.lastFailure.${lastFailure.status}`, {
              time: formatRelativeTime(lastFailure.at, i18n.language),
            }) : null].filter(Boolean).join(' · ')}
        </p>
      ) : null}
      {service.healthReason ? (
        <p className="text-xs text-[color:var(--warning-text)]">{t('services.unhealthy')}</p>
      ) : null}
      {service.originsWithoutTeamSignIn.map((origin) => (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--warning-text)]" key={origin}
          data-testid="service-no-sign-in">
          <span>{t('services.noSignIn', { origin: hostOf(origin) })}</span>
          <button className="text-[color:var(--lnk)] hover:underline" disabled={signIn.isPending}
            onClick={() => signIn.open(() => setError(t('services.signInError')))} type="button">
            {t('services.signIn')}
          </button>
        </div>
      ))}
      {service.authorized ? null : (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--warning-text)]">
          <span>{t('services.unauthorized')}</span>
          {reauthorize ? (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
              onClick={reauthorize} type="button">
              {t('services.reauthorize')}
            </button>
          ) : null}
        </div>
      )}
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </li>
  )
}
