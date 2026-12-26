import type { CommsCustomerImportBatch } from '@nessie/schemas'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { downloadCustomerImportIssues } from '../../../../facades/comms-customer-imports/download'
import { importContextLost, importErrorKey } from '../../../../facades/comms-customer-imports/errors'
import type { useAddContactsImport } from '../../../../facades/comms-customer-imports/useAddContactsImport'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Button } from '../../../primitives/Button'
import { StepHeading } from '../../../shared/StepHeading'
import { ImportMappingStep } from '../import/ImportMappingStep'
import { ImportReceipts } from '../import/ImportReceipts'
import { ImportSheetStep } from '../import/ImportSheetStep'
import type { ImportRequest } from './useImportChoice'

type Flow = ReturnType<typeof useAddContactsImport>

/** What is being read, for the line that says so: a file by its name, an app, or the pasted text. */
export type Reading = { kind: ImportRequest['reading'] | 'hubspot' | 'text'; name?: string | undefined }

const READING_KIND: Record<CommsCustomerImportBatch['source']['kind'], Reading['kind']> = {
  document: 'file', hubspot: 'hubspot', linkedin: 'linkedin', mailchimp: 'mailchimp', text: 'text', upload: 'file',
}

/** The reading as the batch itself names it, for a dialog reopened onto an import already under way. */
export const readingOf = (batch: CommsCustomerImportBatch): Reading =>
  ({ kind: READING_KIND[batch.source.kind], name: batch.source.filename || undefined })

/**
 * Reading: what is being read and, for another service, how far it has got.
 * A failure stops the reading where it stands and says what to do; the
 * person tries again or goes back.
 */
export const ReadingBody = ({ batch, error, onRetry, reading }: {
  batch: CommsCustomerImportBatch | null
  error: string | null
  onRetry: (() => void) | undefined
  reading: Reading | null
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const title = reading ? t(`add.reading.${reading.kind}`, { name: reading.name ?? '' }) : t('import.loading')
  const rows = batch?.reading?.rows ?? 0
  return (
    <div className="grid gap-4">
      <StepHeading
        text={rows > 0
          ? t('add.reading.soFar', { count: rows, shown: new Intl.NumberFormat(i18n.language).format(rows) }) : undefined}
        title={title}
      />
      {error ? (
        onRetry ? <Button className="justify-self-start" onClick={onRetry}>{t('import.retry')}</Button> : null
      ) : <progress aria-label={title} className="h-2 w-full" style={{ accentColor: 'var(--accent)' }} />}
    </div>
  )
}

/**
 * Columns: what each column holds, for a source whose columns could not be
 * read unaided, or whose reading the person wants to correct, and the
 * worksheet and header row behind it. Saving the columns is what makes the
 * people checkable again. Back returns to where the person came from: the
 * people when they asked to change the columns, the file otherwise.
 */
export const ColumnsBody = ({ batch, flow, onDiscard, onPreviewed, onReview, onStep, step }: {
  batch: CommsCustomerImportBatch
  flow: Flow
  onDiscard: () => void
  /** A new worksheet or header row is a new set of people. */
  onPreviewed: () => void
  /** Back to the people, as the saved columns read them. */
  onReview: () => void
  onStep: (step: 'mapping' | 'sheet') => void
  step: 'mapping' | 'sheet'
}) => {
  const { api, busy, perform } = flow
  return step === 'sheet' ? (
    <ImportSheetStep
      batch={batch}
      busy={busy}
      onBack={batch.selection ? () => onStep('mapping') : onDiscard}
      onPreview={async (selection) => {
        const next = await perform(() => api.preview(batch.id, selection))
        if (!next) return
        onPreviewed()
        onStep('mapping')
      }}
    />
  ) : (
    <ImportMappingStep
      batch={batch}
      busy={busy}
      // Saved columns mean the person came from the people; none saved, from the file.
      onBack={batch.mappingHash ? onReview : onDiscard}
      onChangeSheet={() => onStep('sheet')}
      onSave={async (mappings) => {
        const next = await perform(() => api.mapping(batch.id, mappings))
        if (next) onReview()
      }}
      onSuggest={async () => { await perform(() => api.suggest(batch.id)) }}
    />
  )
}

/**
 * Which rows are in and which are not, one receipt a row, with the reason
 * beside each that is not, a replay for a row whose write is uncertain, and
 * the same as a file to take away.
 */
export const ReceiptsBody = ({ batch, flow, scope }: {
  batch: CommsCustomerImportBatch
  flow: Flow
  scope: string
}) => {
  const { t } = useTranslation('commsCrm')
  const { token, readCurrentToken } = useAuthSession()
  const currentScope = useRef(scope)
  currentScope.current = scope
  const [downloading, setDownloading] = useState(false)
  const download = async () => {
    if (!token || downloading) return
    setDownloading(true)
    try {
      await downloadCustomerImportIssues(batch.id, token,
        () => currentScope.current === scope && readCurrentToken() === token)
    } catch (failure) {
      if (importContextLost(failure)) flow.forget(failure)
      else flow.setError(importErrorKey(failure))
    } finally { setDownloading(false) }
  }
  const countKeys = ['imported', 'skipped', 'invalid', 'failed', 'uncertain', 'pending'] as const
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-1 text-sm text-[color:var(--tx2)]" role="status">
        <p>{t('import.totalRows', { count: batch.counts.total })}</p>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
          {countKeys.map((key) => (
            <div className="flex gap-1" key={key}>
              <dt>{t(`import.outcomes.${key}`)}:</dt>
              <dd>{batch.counts[key]}</dd>
            </div>
          ))}
        </dl>
      </div>
      <ImportReceipts
        batch={batch}
        busy={flow.busy}
        onContextLost={flow.forget}
        onRetry={async (ordinal) => {
          if (batch.mappingHash) await flow.perform(() => flow.api.retryRow(batch.id, batch.mappingHash ?? '', ordinal))
        }}
        scope={scope}
      />
      <Button className="justify-self-start" disabled={downloading} onClick={() => void download()}>
        {t(downloading ? 'import.downloading' : 'import.downloadIssues')}
      </Button>
    </div>
  )
}
