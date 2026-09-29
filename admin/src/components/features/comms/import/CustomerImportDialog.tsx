import { CommsCustomerImportBatchSchema } from '@nessie/schemas'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { downloadCustomerImportIssues } from '../../../../facades/comms-customer-imports/download'
import { importCodeKey, importContextLost, importErrorKey } from '../../../../facades/comms-customer-imports/errors'
import { importHasStarted } from '../../../../facades/comms-customer-imports/lifecycle'
import { useCustomerImport } from '../../../../facades/comms-customer-imports/useCustomerImport'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Notice } from '../../../primitives/Notice'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { ImportCounts } from './ImportCounts'
import { ImportMappingStep } from './ImportMappingStep'
import { ImportReceipts } from './ImportReceipts'
import { ImportReviewStep } from './ImportReviewStep'
import { ImportSheetStep } from './ImportSheetStep'
import { ImportSourceStep } from './ImportSourceStep'

type Props = {
  importId: string | null
  initialTeam: string
  onBatchId: (id: string) => void
  onClose: () => void
  onReset: () => void
  open: boolean
}

const ImportDialog = ({
  importId, initialTeam, onBatchId, onClose, onReset, open, scope,
}: Props & { scope: string }) => {
  const { t, i18n } = useTranslation('commsCrm')
  const { token, readCurrentToken } = useAuthSession()
  const currentScope = useRef(scope)
  currentScope.current = scope
  const authorities = useCustomerAuthorities()
  const validId = importId && CommsCustomerImportBatchSchema.shape.id.safeParse(importId).success ? importId : null
  const state = useCustomerImport({ importId: validId, onBatchId, open, scope })
  const { api, batch, busy, error, perform, running, setStep, step } = state
  const [downloading, setDownloading] = useState(false)
  const team = authorities.data?.teams.find((row) => row.id === batch?.teamId)?.name ?? ''
  const close = () => { state.pause(); onClose() }
  const changeSource = async () => {
    state.pause()
    if (batch && batch.state !== 'completed' && batch.state !== 'cancelled' && batch.state !== 'expired') {
      const cancelled = await perform(() => api.cancel(batch.id))
      if (!cancelled) return
    }
    onReset()
    setStep('source')
  }
  const download = async () => {
    if (!batch || !token || downloading) return
    setDownloading(true)
    try {
      await downloadCustomerImportIssues(batch.id, token,
        () => currentScope.current === scope && readCurrentToken() === token)
    } catch (failure) {
      if (importContextLost(failure)) state.forget(failure)
      else state.setError(importErrorKey(failure))
    } finally { setDownloading(false) }
  }
  const retryRow = async (ordinal: number) => {
    if (batch?.mappingHash) await perform(() => api.retryRow(batch.id, batch.mappingHash ?? '', ordinal))
  }
  const validation = step === 'validation'
  const counts = validation ? batch?.validation?.counts : batch?.counts
  const terminal = batch && ['completed', 'cancelled', 'expired'].includes(batch.state)
  const started = batch && importHasStarted(batch)
  const blocked = batch && ['blocked', 'approval_required', 'input_required', 'denied'].includes(batch.state)

  return (
    <Dialog description={t(`import.steps.${step}`)} onClose={close} open={open} size={batch?.selection ? 'xl' : 'lg'}
      title={t('import.title')}>
      <div className="grid min-w-0 gap-4 pt-4">
        <FormError>{error ? t(error) : importId && !validId ? t('import.errors.unavailable') : undefined}</FormError>
        {batch ? (
          <div className="grid gap-1 text-sm text-[color:var(--tx2)]">
            <p className="break-words">{t('import.sourceDestination', { filename: batch.source.filename, team })}</p>
            {batch.source.savedAt ? <p className="text-xs text-[color:var(--tx3)]">
              {t(batch.source.native ? 'import.nativeSaved' : 'import.saved', {
                time: new Date(batch.source.savedAt).toLocaleString(i18n.language), filename: batch.source.filename,
              })}
            </p> : null}
            {!terminal ? <p className="text-xs text-[color:var(--tx3)]">
              {t('import.expires', { time: new Date(batch.expiresAt).toLocaleString(i18n.language) })}
            </p> : null}
          </div>
        ) : null}
        {batch && (batch.notice || blocked) ? <Notice role="alert" tone="warning">
          {t(batch.notice?.code === 'UNCERTAIN_WRITES' ? 'import.uncertainCaution'
            : blocked && batch.state !== 'blocked' ? `import.states.${batch.state}`
              : batch.notice ? importCodeKey(batch.notice.code) : 'import.states.blocked')}
        </Notice> : null}
        {!batch && busy && validId ? <p role="status">{t('import.loading')}</p> : null}
        {!batch && !(busy && validId) ? (
          <>
            {importId ? <button className="admin-button admin-button-secondary justify-self-start" onClick={onReset} type="button">
              {t('import.newImport')}
            </button> : null}
            <ImportSourceStep busy={busy} initialTeam={initialTeam} onClose={close} onCreate={async (input) => {
              const next = await perform(() => api.create(input))
              if (next) state.remember(next)
            }} scope={scope} />
          </>
        ) : null}
        {batch && step === 'sheet' && !started ? <ImportSheetStep batch={batch} busy={busy} onBack={() => void changeSource()}
          onPreview={async (selection) => {
            const next = await perform(() => api.preview(batch.id, selection))
            if (next) setStep('mapping')
          }} /> : null}
        {batch && step === 'mapping' && !started ? <ImportMappingStep batch={batch} busy={busy} onBack={() => setStep('sheet')}
          onSave={async (mappings) => {
            const next = await perform(() => api.mapping(batch.id, mappings))
            if (next) setStep('review')
          }} onSuggest={async () => { await perform(() => api.suggest(batch.id)) }} /> : null}
        {batch && step === 'review' && !started ? <ImportReviewStep batch={batch} busy={busy} onBack={() => setStep('mapping')}
          onImport={state.begin} onValidate={async () => {
            const next = await perform(() => api.validate(batch.id))
            if (next?.validation) setStep('validation')
          }} /> : null}
        {batch && started && step === 'review' ? (
          <button className="admin-button admin-button-secondary justify-self-start" onClick={() => setStep('results')} type="button">
            {t('import.steps.results')}
          </button>
        ) : null}
        {batch && (validation || step === 'progress' || step === 'results') ? (
          <>
            {counts ? <ImportCounts counts={counts} validation={validation} /> : null}
            {step === 'progress' ? (
              <div className="grid gap-2">
                <progress aria-label={t('import.progress')} className="h-2 w-full accent-[var(--accent)]"
                  max={Math.max(1, batch.counts.total)} value={batch.counts.total - batch.counts.pending} />
                <p className="text-sm text-[color:var(--tx3)]" role="status">{t(running ? 'import.importing' : 'import.paused')}</p>
                <FormActions>
                  <button className="admin-button admin-button-secondary" disabled={busy} onClick={async () => {
                    state.pause()
                    const cancelled = await perform(() => api.cancel(batch.id))
                    if (cancelled && ['cancelled', 'completed', 'expired'].includes(cancelled.state)) setStep('results')
                  }} type="button">{t('import.cancelImport')}</button>
                  {running ? <button className="admin-button admin-button-secondary" onClick={state.pause} type="button">
                    {t('import.pause')}
                  </button> : <button className="admin-button admin-button-primary" disabled={busy || Boolean(blocked && !started)}
                    onClick={() => void state.begin()} type="button">{t('import.resume')}</button>}
                  {blocked && started ? <button className="admin-button admin-button-secondary"
                    onClick={() => setStep('results')} type="button">{t('import.steps.results')}</button> : null}
                </FormActions>
              </div>
            ) : (
              <>
                {validation ? <Notice tone="info">{t('import.validationCaution')}</Notice> : null}
                {terminal && batch.state !== 'completed' ? <Notice tone="warning">{t(`import.states.${batch.state}`)}</Notice> : null}
                <ImportReceipts batch={batch} busy={busy} onContextLost={state.forget}
                  onRetry={retryRow} scope={scope} validation={validation} />
                <button className="admin-button admin-button-secondary justify-self-start" disabled={downloading}
                  onClick={() => void download()} type="button">{t(downloading ? 'import.downloading' : 'import.downloadIssues')}</button>
                <FormActions>
                  {validation ? <>
                    <button className="admin-button admin-button-secondary" disabled={busy} onClick={() => setStep('mapping')} type="button">
                      {t('import.correctMappings')}
                    </button>
                    <button className="admin-button admin-button-primary" disabled={busy} onClick={() => void state.begin()} type="button">
                      {t(busy ? 'import.working' : 'import.start')}
                    </button>
                  </> : <>
                    <button className="admin-button admin-button-secondary" disabled={busy} onClick={() => void changeSource()} type="button">
                      {t('import.newImport')}
                    </button>
                    <button className="admin-button admin-button-primary" onClick={close} type="button">{t('import.done')}</button>
                  </>}
                </FormActions>
              </>
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  )
}

/** A new account mounts a fresh dialog before any previous-account sample paints. */
export const CustomerImportDialog = (props: Props) => {
  const { me } = useAuthSession()
  const scope = me ? JSON.stringify([me.user.id, me.context.organizationId, me.context.teamId]) : ''
  const previousScope = useRef(scope)
  const { onClose, onReset } = props
  useEffect(() => {
    if (previousScope.current !== scope) { onReset(); onClose() }
    previousScope.current = scope
  }, [onClose, onReset, scope])
  if (!me) return null
  return <ImportDialog key={scope} {...props} scope={scope} />
}
