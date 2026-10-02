import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { ExecutorPairingPreview, ExecutorScope } from '@nessie/schemas'
import type { ProjectRecord } from '../../../lib/api-client'
import { getBaseUrl, getExecutorApiOrigin } from '../../../lib/api-client'
import { isDesktopApp } from '../../../lib/desktop'
import {
  cancelCompanionPairing, confirmCompanionPairing, executorCompanionStatus, startCompanionPairing,
} from '../../../lib/executor-companion'
import {
  useClaimExecutorPairing,
  useExecutorPairingOptions,
  useExecutorPairingStatus,
  usePreviewExecutorPairing,
} from '../../../facades/executors/pairing'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { ExecutorPairingReview } from './ExecutorPairingReview'

type ExecutorPairDialogProps = {
  initialAudience?: 'personal' | 'team'
  fixedProjectId?: string
  onClose: () => void
  onFinished: (executorId: string) => void
  open: boolean
  projects: ProjectRecord[]
}

// Mount each opening afresh: a dismissed code must never reappear on reopening.
export const ExecutorPairDialog = (props: ExecutorPairDialogProps) =>
  props.open ? <PairingSession {...props} /> : null

const PairingSession = ({
  fixedProjectId, initialAudience, onClose, onFinished, projects,
}: ExecutorPairDialogProps) => {
  const { t } = useTranslation('executors')
  const options = useExecutorPairingOptions(true)
  const previewMutation = usePreviewExecutorPairing()
  const claimMutation = useClaimExecutorPairing()
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<ExecutorPairingPreview | null>(null)
  const [executorId, setExecutorId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)
  const [canPairHere, setCanPairHere] = useState(false)
  const [localPairing, setLocalPairing] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)
  const status = useExecutorPairingStatus(executorId)
  const remaining = preview ? Math.max(0, Math.ceil((Date.parse(preview.expiresAt) - now) / 1_000)) : 0
  const paired = status.data !== undefined && !['pending_pairing', 'revoked'].includes(status.data.status)
  const rejected = status.data?.status === 'revoked'
  const busy = localBusy || previewMutation.isPending || claimMutation.isPending

  useEffect(() => {
    if (!isDesktopApp()) return
    let active = true
    void executorCompanionStatus().then((companion) => {
      if (active) setCanPairHere(companion.platform !== 'macos'
        && ['available', 'workspace_only'].includes(companion.availability))
    }).catch(() => undefined)
    return () => { active = false }
  }, [])

  const pairHere = async () => {
    setLocalBusy(true)
    setError(null)
    try {
      const localCode = await startCompanionPairing(getExecutorApiOrigin(getBaseUrl()))
      setLocalPairing(true)
      setCode(localCode)
      setPreview(await previewMutation.mutateAsync(localCode))
      setNow(Date.now())
    } catch {
      setError(t('pairing.startFailed'))
    } finally { setLocalBusy(false) }
  }

  const confirmHere = async () => {
    setLocalBusy(true)
    setError(null)
    try { await confirmCompanionPairing() } catch {
      setError(t('pairing.unconfirmed'))
    } finally { setLocalBusy(false) }
  }

  const close = async () => {
    if (localPairing && !paired) await cancelCompanionPairing().catch(() => undefined)
    onClose()
  }

  useEffect(() => {
    if (!preview || paired) return
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [paired, preview])

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      setPreview(await previewMutation.mutateAsync(code))
      setNow(Date.now())
    } catch (cause) {
      setError(cause instanceof ApiClientError && cause.status === 429
        ? t('pairing.tooMany')
        : t('pairing.checkFailed'))
    }
  }

  const claim = async (input: { label: string; scope: ExecutorScope; teamId: string | null }) => {
    if (!preview) return
    setError(null)
    try {
      const result = await claimMutation.mutateAsync({ code, fingerprint: preview.fingerprint, ...input })
      setExecutorId(result.executorId)
      setCode('')
      previewMutation.reset()
      claimMutation.reset()
      if (localPairing) await confirmHere()
    } catch (cause) {
      setError(cause instanceof ApiClientError && cause.status === 429
        ? t('pairing.tooMany')
        : t('pairing.pairFailed'))
    }
  }

  const restart = () => {
    setPreview(null)
    setExecutorId(null)
    setCode('')
    setError(null)
    previewMutation.reset()
    claimMutation.reset()
  }

  return (
    <Dialog
      description={!preview ? t('pairing.description') : undefined}
      dismissDisabled={busy}
      onClose={() => void close()}
      open
      title={paired ? t('pairing.pairedTitle') : executorId ? t('pairing.confirmTitle') : t('pairing.title')}
    >
      <div className="grid gap-4">
        {!preview ? (
          <form className="grid gap-4" onSubmit={(event) => void lookup(event)}>
            <div className="grid gap-2 text-sm text-[color:var(--tx2)]">
              <p>{t('pairing.desktopInstructions')}</p>
              <p>{t('pairing.cliInstructions')}</p>
              <code className="break-all rounded bg-[var(--overlay-weak)] p-3 text-xs">
                nessie-executor login --api {getExecutorApiOrigin(getBaseUrl())} --workspace &quot;/path/to/folder&quot;
              </code>
              <p>{t('pairing.codeHelp')}</p>
            </div>
            {canPairHere ? (
              <button className="admin-button admin-button-secondary" disabled={busy} onClick={() => void pairHere()} type="button">
                {localBusy ? t('pairing.connecting') : t('pairing.connectHere')}
              </button>
            ) : null}
            <label className="grid gap-2 text-sm font-medium text-[color:var(--tx2)]">
              {t('pairing.code')}
              <input
                autoComplete="one-time-code"
                className="admin-input text-center font-mono text-2xl tracking-[0.3em]"
                inputMode="numeric"
                maxLength={8}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, '').slice(0, 8))
                  setError(null)
                }}
                pattern="[0-9]{8}"
                required
                value={code}
              />
            </label>
            <FormError>{error}</FormError>
            <FormActions>
              <button className="admin-button admin-button-secondary" onClick={() => void close()} type="button">{t('pairing.cancel')}</button>
              <button className="admin-button admin-button-primary" disabled={busy || code.length !== 8} type="submit">
                {busy ? t('pairing.checking') : t('pairing.continue')}
              </button>
            </FormActions>
          </form>
        ) : executorId ? (
          <>
            <p className="text-sm text-[color:var(--tx2)]" role="status">
              {paired
                ? t('pairing.paired', { name: preview.machineName })
                : rejected
                  ? t('pairing.declined')
                  : remaining === 0
                    ? t('pairing.expired')
                    : t('pairing.confirmOn', { name: preview.machineName })}
            </p>
            <FormError>{status.isError ? t('pairing.statusFailed') : null}</FormError>
            <FormError>{error}</FormError>
            <FormActions>
              <button className="admin-button admin-button-secondary" onClick={() => void close()} type="button">{t('pairing.close')}</button>
              {localPairing && !paired && !rejected && remaining > 0 ? (
                <button className="admin-button admin-button-primary" disabled={busy} onClick={() => void confirmHere()} type="button">
                  {t('pairing.confirmConnection')}
                </button>
              ) : null}
              {paired ? (
                <button className="admin-button admin-button-primary" onClick={() => onFinished(executorId)} type="button">
                  {t('pairing.openComputer')}
                </button>
              ) : rejected || remaining === 0 ? (
                <button className="admin-button admin-button-primary" onClick={restart} type="button">{t('pairing.newCode')}</button>
              ) : status.isError ? (
                <button className="admin-button admin-button-primary" onClick={() => void status.refetch()} type="button">{t('pairing.retry')}</button>
              ) : null}
            </FormActions>
          </>
        ) : remaining === 0 ? (
          <>
            <p className="text-sm text-[color:var(--tx2)]">{t('pairing.expired')}</p>
            <button className="admin-button admin-button-primary" onClick={restart} type="button">{t('pairing.newCode')}</button>
          </>
        ) : options.data ? (
          <ExecutorPairingReview
            busy={busy}
            error={error}
            fixedProjectId={fixedProjectId}
            initialAudience={initialAudience}
            onBack={restart}
            onClaim={(input) => void claim(input)}
            options={options.data}
            preview={preview}
            projects={projects}
            remaining={remaining}
          />
        ) : (
          <>
            <p className="text-sm text-[color:var(--tx2)]">{options.isError ? t('pairing.teamsFailed') : t('pairing.loadingTeams')}</p>
            {options.isError ? (
              <button className="admin-button admin-button-secondary" onClick={() => void options.refetch()} type="button">{t('pairing.retry')}</button>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  )
}
