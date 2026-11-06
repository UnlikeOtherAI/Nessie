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
  const target = software?.targetVersion ?? software?.availableVersion
  const pending = software?.requested || software?.phase === 'waiting'
  const canUpdate = software?.canRequest && target && actions.onSoftwareUpdate
  const state = !software ? 'unknown' : computer.presence !== 'online' ? 'offline'
    : software.requested ? 'requested' : software.phase
  return (
    <Section title={t('software.title')}>
      <div className="grid gap-1" data-computer-software>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="text-sm font-medium text-[color:var(--tx)]">
            {software ? t('software.version', { version: software.installedVersion }) : t('software.unknown')}
          </p>
          {canUpdate ? (
            <button className="admin-button admin-button-secondary" disabled={busy || actions.softwareUpdatePending}
              onClick={actions.onSoftwareUpdate} type="button">
              {t(pending || actions.softwareUpdatePending ? 'software.pending'
                : busy ? 'software.updating' : 'software.update', { version: target })}
            </button>
          ) : null}
        </div>
          <p aria-live="polite" className="text-sm text-[color:var(--tx2)]">
            {t(`software.states.${state}`, { version: target, name: computer.name })}
          </p>
          {target && software?.canInstall && computer.presence === 'online' && computer.access?.kind !== 'yours' ? (
            <p className="text-sm text-[color:var(--tx2)]">{t('software.ownerOnly')}</p>
          ) : null}
          {canUpdate && !busy ? <p className="text-xs text-[color:var(--tx3)]">{t('software.updateHint')}</p> : null}
          {software && software.phase !== 'unsupported' ? <p className="text-xs text-[color:var(--tx3)]">
            {t(computer.presence !== 'online'
              ? software.automatic ? 'software.automaticOnOffline' : 'software.automaticOffOffline'
              : software.automatic ? 'software.automaticOn' : 'software.automaticOff', { name: computer.name })}
          </p> : null}
          {actions.softwareUpdateError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
            {t('software.requestFailed')}
          </p> : null}
      </div>
    </Section>
  )
}
