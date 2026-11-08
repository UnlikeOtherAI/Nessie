import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useComputerSoftware, useRequestComputerUpdate } from '../../../../facades/executors/software'
import { Section } from '../../../shared/PageBody'
import { FormError } from '../../../shared/FormActions'

const PHASE_WORDS = {
  idle: 'software.current', checking: 'software.phases.checking', available: 'software.phases.available',
  downloading: 'software.phases.downloading', waiting: 'software.phases.waiting', installing: 'software.phases.installing',
  restarting: 'software.phases.restarting', failed: 'software.phases.failed', unsupported: 'software.phases.unsupported',
} as const

/** Installed version and the update action, reached from the computer's existing Overview. */
export const ComputerSoftwarePanel = ({ executorId, computerName, canManage }: {
  executorId: string; computerName: string; canManage: boolean
}) => {
  const { t } = useTranslation('computerPage')
  const record = useComputerSoftware(executorId)
  const request = useRequestComputerUpdate()
  const attempt = useRef<{ executorId: string; requestId: string; fromVersion: string } | null>(null)
  const software = record.data?.id === executorId ? record.data.software : undefined
  const here = request.variables?.executorId === executorId
  const accepted = here ? request.data : undefined
  const failed = here && request.isError
  const busy = here && request.isPending
  const queued = record.data?.softwareUpdateRequested || Boolean(accepted && accepted.requestId !== software?.requestId)
  const progressing = software && ['checking', 'downloading', 'waiting', 'installing', 'restarting'].includes(software.phase)
  const available = software?.availableVersion && software.availableVersion !== software.installedVersion
  const canUpdate = canManage && software?.canInstall && !progressing && (available || software.phase === 'failed' || failed)
  const changed = attempt.current?.executorId === executorId && software
    && software.installedVersion !== attempt.current.fromVersion && software.phase === 'idle'
  const update = () => {
    if (!software) return
    const previous = attempt.current
    // A lost HTTP reply retries the same id until the computer's report proves receipt.
    const same = failed && previous?.executorId === executorId && software.requestId !== previous.requestId
    const requestId = same ? previous.requestId : crypto.randomUUID()
    attempt.current = { executorId, requestId, fromVersion: software.installedVersion }
    request.mutate({ executorId, requestId })
  }
  const status = queued ? t('software.queued')
    : changed ? t('software.updated', { version: software?.installedVersion })
      : software?.phase === 'idle' ? t(software.lastCheckedAt ? 'software.current' : 'software.notChecked')
        : software ? t(PHASE_WORDS[software.phase], {
          version: software.targetVersion ?? software.availableVersion ?? '',
        }) : t('software.notReported')
  return (
    <div data-testid="computer-software"><Section title={t('software.title')}>
      {record.isPending ? <p className="text-sm text-[color:var(--tx2)]" role="status">{t('software.loading')}</p>
        : record.isError ? <>
          <p className="text-sm text-[color:var(--tx2)]" role="alert">{t('software.readFailed')}</p>
          <button className="admin-button admin-button-secondary min-h-11" onClick={() => void record.refetch()}
            type="button">{t('software.retryRead')}</button>
        </> : <>
          {software ? <>
            <p className="text-sm font-medium text-[color:var(--tx)]">
              {t('software.version', { version: software.installedVersion })}
            </p>
            <p className="text-sm text-[color:var(--tx2)]">
              {t(software.automatic ? 'software.automaticOn' : 'software.automaticOff')}{' '}
              {t('software.automaticHint', { name: computerName })}
            </p>
          </> : null}
          <p className="text-sm text-[color:var(--tx2)]" role="status">{status}</p>
          {software?.canInstall === false ? (
            <p className="text-sm text-[color:var(--tx2)]">{t('software.localSetup')}</p>
          ) : null}
          {canUpdate ? <button className="admin-button admin-button-primary min-h-11" disabled={busy || queued || progressing}
            onClick={update} type="button">
            {busy || queued ? t('software.requesting') : software.phase === 'failed' || failed
              ? t('software.retryUpdate') : t('software.update', { version: software.availableVersion })}
          </button> : null}
          <FormError>{failed ? t('software.requestFailed') : null}</FormError>
        </>}
    </Section></div>
  )
}
