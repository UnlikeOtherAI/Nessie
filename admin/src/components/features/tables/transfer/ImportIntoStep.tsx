import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableDetailResponse, TableImportProposal, TableImportSourceRequest } from '@nessie/schemas'
import { claimError } from '../../../../lib/claimed-errors'
import { Select } from '../../../shared/FormControls'
import { useStartTableImport } from '../api'
import { liveColumns } from '../grid/column-types'
import { formatCount } from '../present'
import { importFailureMessage } from './import-failure'
import { defaultTargets, draftsFromProposal, intoTableMapping, type ImportTarget } from './import-mapping'
import {
  ImportColumnTools, ImportHeadingsSwitch, ImportReadLine, matchesFind, useCardList, usePlaceName,
} from './ImportReadLine'

type ImportIntoStepProps = {
  proposal: TableImportProposal
  source: TableImportSourceRequest
  detail: TableDetailResponse
  onStarted: (importId: string) => void
  /** Read the file again with the first row as the headings, or as data. */
  onHeadings: (firstRowIsHeadings: boolean) => void
}

const targetValue = (target: ImportTarget | undefined): string =>
  target?.kind === 'into' ? `into:${target.key}` : target?.kind === 'new' ? 'new' : 'skip'
const readTarget = (value: string): ImportTarget => {
  if (value.startsWith('into:')) return { kind: 'into', key: value.slice(5) }
  return value === 'new' ? { kind: 'new' } : { kind: 'skip' }
}

/**
 * Step 2 when the rows go into a table that exists (Import rows from its More
 * menu): each file column matched to one of the table's columns, with Don't
 * import and New column as choices.
 * docs/plans/2026-11-17-team-databases/interface.md → "6. Import"
 */
export const ImportIntoStep = ({ detail, onHeadings, onStarted, proposal, source }: ImportIntoStepProps) => {
  const { t } = useTranslation('tablesTransfer')
  const card = useCardList()
  const start = useStartTableImport()
  const columns = liveColumns(detail.columns)
  const placeName = usePlaceName()
  const [drafts] = useState(() => draftsFromProposal(proposal, placeName))
  const [targets, setTargets] = useState(() => defaultTargets(drafts, columns))
  const [find, setFind] = useState('')
  const [tried, setTried] = useState(false)
  const mapping = intoTableMapping(drafts, targets)
  const taken = new Set([...targets.values()].flatMap((target) => target.kind === 'into' ? [target.key] : []))

  const submit = () => {
    setTried(true)
    if (mapping.length === 0) return
    start.mutate({ source, mapping, intoTable: detail.table.id },
      { onError: claimError, onSuccess: (started) => onStarted(started.id) })
  }

  return (
    <section aria-labelledby="table-import-into" className="grid gap-4" data-testid="import-into">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]" id="table-import-into">
        {t('import.columns.title')}
      </h2>
      <ImportReadLine proposal={proposal} />
      <p className="text-sm text-[color:var(--tx2)]">
        <Trans components={{ strong: <strong className="font-semibold text-[color:var(--tx)]" /> }}
          i18nKey="import.into.adding" ns="tablesTransfer" values={{ name: detail.table.name }} />
      </p>
      <ImportHeadingsSwitch checked={proposal.firstRowIsHeadings} onChange={onHeadings} />
      <ImportColumnTools find={find} included={mapping.length} onFind={setFind} total={drafts.length} />
      {tried && mapping.length === 0 ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('import.columns.noneIncluded')}</p>
      ) : null}
      <ul aria-label={t('import.columns.list')} className={card ? 'grid gap-3'
        : 'max-h-[min(60vh,36rem)] overflow-y-auto border-t border-[color:var(--sep)]'}>
        {drafts.filter((draft) => matchesFind(find, draft.label)).map((draft) => {
          const current = targets.get(draft.source)
          return (
            <li className={card ? 'grid gap-2 rounded-[var(--surface-radius)] border border-[color:var(--sep)] p-3'
              : 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-3 border-b '
              + 'border-[color:var(--sep)] py-2'} data-testid="import-match" key={draft.source}>
              <span className="min-w-0 truncate text-sm font-medium text-[color:var(--tx)]">{draft.label}</span>
              <Select aria-label={t('import.into.target', { heading: draft.label })}
                onChange={(event) => {
                  const next = readTarget(event.target.value)
                  setTargets((previous) => new Map(previous).set(draft.source, next))
                }} value={targetValue(current)}>
                {columns.map((column) => (
                  <option disabled={taken.has(column.key) && targetValue(current) !== `into:${column.key}`}
                    key={column.id} value={`into:${column.key}`}>{column.name}</option>
                ))}
                <option value="skip">{t('import.into.skip')}</option>
                <option value="new">{t('import.into.new')}</option>
              </Select>
              <span className="min-w-0 truncate text-xs text-[color:var(--tx3)]">
                {draft.samples.length > 0 ? draft.samples.join(' · ') : t('import.columns.noSamples')}
              </span>
            </li>
          )
        })}
      </ul>
      {start.isError ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {importFailureMessage(start.error, detail.limits.maxRows)}
        </p>
      ) : null}
      <div>
        <button aria-busy={start.isPending} className="admin-button admin-button-primary" disabled={start.isPending}
          onClick={submit} type="button">
          {t('import.start', { count: proposal.rowCount, formatted: formatCount(proposal.rowCount) })}
        </button>
      </div>
    </section>
  )
}
