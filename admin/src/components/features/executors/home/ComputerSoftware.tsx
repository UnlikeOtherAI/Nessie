import { useTranslation } from 'react-i18next'
import { Section } from '../../../shared/PageBody'
import type { ComputerDetail, ComputerPageActions } from './computer-page-model'

const ACTIVE = new Set(['downloading', 'waiting', 'installing', 'restarting'])

/** Installed software belongs beside this computer's presence and current work. */
export const ComputerSoftware = ({ computer, actions }: {
  computer: ComputerDetail; actions: ComputerPageActions
}) => {
  const { t } = useTranslation('computerPage')
  const software = computer.software
  const busy = Boolean(software && (software.requested || ACTIVE.has(software.phase)))
  const state = !software ? 'unknown' : computer.presence !== 'online' ? 'offline'
    : software.requested ? 'requested' : software.phase
  return (
    <Section title={t('software.title')}>
      <div className="flex flex-wrap items-start justify-between gap-3" data-computer-software>
        <div className="grid min-w-0 gap-1">
          <p className="text-sm font-medium text-[color:var(--tx)]">
            {software ? t('software.version', { version: software.installedVersion }) : t('software.unknown')}
          </p>
          <p aria-live="polite" className="text-sm text-[color:var(--tx2)]">
            {t(`software.states.${state}`, { version: software?.availableVersion })}
          </p>
          {software && software.phase !== 'unsupported' ? <p className="text-xs text-[color:var(--tx3)]">
            {t(software.automatic ? 'software.automaticOn' : 'software.automaticOff')}
          </p> : null}
          {actions.softwareUpdateError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
            {t('software.requestFailed')}
          </p> : null}
        </div>
        {software?.canRequest && software.availableVersion && actions.onSoftwareUpdate ? (
          <button className="admin-button admin-button-secondary" disabled={busy || actions.softwareUpdatePending}
            onClick={actions.onSoftwareUpdate} type="button">
            {t(busy || actions.softwareUpdatePending ? 'software.updating' : 'software.update')}
          </button>
        ) : null}
      </div>
    </Section>
  )
}
