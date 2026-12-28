import type { DevMachine } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useDevMachinePause } from '../../../../facades/dev/hooks'
import { formatDateTime } from '../../../../i18n/formatters'
import { Notice } from '../../../primitives/Notice'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'

/** One hour from now, or tomorrow at 08:00 on this device's clock. */
const pauseUntil = (choice: 'hour' | 'tomorrow'): string => {
  // A duration still lasts 60 minutes when the local clock repeats an hour.
  if (choice === 'hour') return new Date(Date.now() + 3_600_000).toISOString()
  const at = new Date()
  at.setDate(at.getDate() + 1)
  at.setHours(8, 0, 0, 0)
  return at.toISOString()
}

/**
 * "Pause all work" for a machine's page: the header action that starts a
 * pause for somebody who may manage the machine, and the notice that says a
 * pause is on, who started it, until when, and offers Resume.
 */
export const useDevMachinePauseControl = (machine: DevMachine | undefined) => {
  const { t, i18n } = useTranslation('dev')
  const { pause, resume } = useDevMachinePause(machine?.id ?? '')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const canManage = Boolean(machine?.viewer.canManage)
  const actions: PageHeaderAction[] = machine && canManage && !machine.pause ? [{
    id: 'pause-all', kind: 'menu', label: t('pauseAll.action'), priority: 70, disabled: pause.isPending,
    items: [
      { id: 'pause-hour', label: t('pauseAll.hour'), onSelect: () => pause.mutate({ until: pauseUntil('hour') }) },
      { id: 'pause-tomorrow', label: t('pauseAll.tomorrow'),
        onSelect: () => pause.mutate({ until: pauseUntil('tomorrow') }) },
      { id: 'pause-manual', label: t('pauseAll.manual'), onSelect: () => pause.mutate({ until: null }) },
      { id: 'pause-note', kind: 'note', label: t('pauseAll.note') },
    ],
  }] : []
  const paused = machine?.pause ?? null
  const notice = paused ? (
    <Notice tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-3" data-testid="dev-machine-paused">
        <span>
          {t(`pauseAll.${paused.by ? 'by' : 'on'}${paused.until ? 'Until' : 'Open'}`, {
            name: paused.by?.name ?? '',
            time: paused.until ? formatDateTime(paused.until, locale) : '',
          })}{' '}
          {t('pauseAll.kept')}
        </span>
        {canManage ? (
          <button className="admin-button admin-button-secondary min-h-11" disabled={resume.isPending} type="button"
            onClick={() => resume.mutate()}>{t('pauseAll.resume')}</button>
        ) : null}
      </div>
    </Notice>
  ) : null
  const failed = pause.isError || resume.isError
    ? <p className="text-sm text-[color:var(--danger)]" role="alert">{t('pauseAll.failed')}</p> : null
  return { actions, notice, failed }
}
