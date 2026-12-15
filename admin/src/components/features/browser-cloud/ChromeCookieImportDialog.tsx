import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useMutation } from '../../../providers/useContentMutation'
import { useTranslation } from 'react-i18next'

import type { AgentRecord } from '../../../lib/api-client'
import { browserCloudKeys } from '../../../facades/browser-cloud/keys'
import { useExecutors } from '../../../facades/executors/hooks'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'

type ImportState = 'pending' | 'importing' | 'imported' | 'failed' | 'unknown' | 'cancelled'
type ImportRecord = { errorCode: string | null; expiresAt: string; id: string; state: ImportState }
type Props = { agent: AgentRecord; onClose: () => void; open: boolean; threadId: string }

const exactHttpsOrigins = (value: string): string[] => value
  .split(/[\n,]/)
  .map((entry) => entry.trim())
  .filter(Boolean)
  .flatMap((entry) => {
    try {
      const url = new URL(entry)
      return url.protocol === 'https:' && !url.username && !url.password
        && !url.port && url.origin === entry ? [entry] : []
    } catch {
      return []
    }
  })

/**
 * An online executor is not evidence that its signed Chrome helper is ready.
 * This shares the real import protocol. The person may create a short-lived
 * offer for their chosen executor, but the screen never treats that as proof
 * that Chrome, the helper, or Browserbase completed an import.
 */
export const ChromeCookieImportDialog = ({ agent, onClose, open, threadId }: Props) => {
  const { t } = useTranslation('browserCloud')
  const apiClient = useApiClient()
  const executors = useExecutors()
  const [executorId, setExecutorId] = useState('')
  const [originsText, setOriginsText] = useState('')
  const [requestId, setRequestId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const origins = useMemo(() => exactHttpsOrigins(originsText), [originsText])
  const privateOnline = (executors.data ?? []).filter((executor) =>
    executor.scope.kind === 'private' && executor.status === 'online',
  )
  const create = useMutation({
    mutationFn: () => apiClient.post<ImportRecord>('/api/v1/executors/browser-cookie-imports', {
      agentId: agent.id, executorId, origins, threadId,
    }),
    onSuccess: (result) => setRequestId(result.id),
  })
  const status = useQuery<ImportRecord>({
    enabled: requestId !== null,
    queryKey: browserCloudKeys.cookieImport(requestId ?? undefined),
    queryFn: () => apiClient.get('/api/v1/executors/browser-cookie-imports/' + requestId),
    refetchInterval: (query) => {
      const state = query.state.data?.state
      return state === 'pending' || state === 'importing' ? 2_000 : false
    },
  })
  const cancel = useMutation({
    mutationFn: () => apiClient.delete<void>('/api/v1/executors/browser-cookie-imports/' + requestId),
    onSuccess: () => void status.refetch(),
  })
  const canRequest = executorId !== '' && origins.length > 0 && !create.isPending
  const active = status.data?.state === 'pending' || status.data?.state === 'importing'
  const expiresAt = status.data?.expiresAt ?? create.data?.expiresAt ?? null
  const secondsLeft = expiresAt === null ? null : Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1_000))
  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [active])

  return (
    <Dialog
      description={t('import.description')}
      onClose={onClose}
      open={open}
      size="lg"
      title={t('import.title')}
    >
      <div className="grid gap-4">
        <div className="grid gap-1 text-sm text-[color:var(--tx2)]">
          <span>{t('import.destination', { agent: agent.name })}</span>
          <span>{t('import.retention')}</span>
          <span>{t('import.expiry')}</span>
        </div>
        <label className="grid gap-1 text-sm text-[color:var(--tx)]">
          {t('import.executorLabel')}
          <select className="admin-input" disabled={active || privateOnline.length === 0} onChange={(event) => setExecutorId(event.target.value)} value={executorId}>
            <option value="">{t('import.executorPlaceholder')}</option>
            {privateOnline.map((executor) => <option key={executor.id} value={executor.id}>{executor.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm text-[color:var(--tx)]">
          {t('import.originsLabel')}
          <textarea className="admin-input min-h-24" disabled={active} onChange={(event) => setOriginsText(event.target.value)} placeholder={t('import.originsPlaceholder')} value={originsText} />
          <span className="text-xs text-[color:var(--tx3)]">{t('import.originsHelp')}</span>
        </label>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('import.helperNotVerified')}
        </p>
        {active && secondsLeft !== null ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('import.waiting', { time: `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}` })}
          </p>
        ) : null}
        {status.data?.state === 'imported' ? <FormSuccess>{t('import.imported')}</FormSuccess> : null}
        {status.data?.state === 'failed' || status.data?.state === 'unknown' ? (
          <FormError>{t('import.failed', { error: status.data.errorCode ? t('import.errorCode', { code: status.data.errorCode }) : '' })}</FormError>
        ) : null}
        <FormError>{create.isError ? t('import.requestFailed') : null}</FormError>
        <FormActions>
          {active ? <button className="admin-button admin-button-danger" disabled={cancel.isPending} onClick={() => cancel.mutate()} type="button">{cancel.isPending ? t('import.cancelling') : t('import.cancel')}</button> : null}
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('common.close')}</button>
          <button className="admin-button admin-button-primary" disabled={!canRequest} onClick={() => create.mutate()} type="button">{create.isPending ? t('import.requesting') : t('import.request')}</button>
        </FormActions>
      </div>
    </Dialog>
  )
}
