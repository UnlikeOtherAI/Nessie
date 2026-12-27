import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableImportProposal, TableImportSourceRequest } from '@nessie/schemas'
import { claimError } from '../../../../lib/claimed-errors'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { useStartTableImport } from '../api'
import { audienceProjectId, TableAudienceField, type TableAudience } from '../dialogs/TableAudienceField'
import { useTablesPaths } from '../paths'
import { formatCount } from '../present'
import { ImportColumnEditor } from './ImportColumnEditor'
import { importFailureMessage } from './import-failure'
import {
  draftProblems, draftsFromProposal, newTableMapping, tableNameFromFile, type ImportColumnDraft,
} from './import-mapping'
import {
  ImportColumnTools, ImportHeadingsSwitch, ImportReadLine, matchesFind, useCardList, usePlaceName,
} from './ImportReadLine'

type ImportColumnsStepProps = {
  proposal: TableImportProposal
  source: TableImportSourceRequest
  maxRows: number
  onStarted: (importId: string) => void
  /** Read the file again with the first row as the headings, or as data. */
  onHeadings: (firstRowIsHeadings: boolean) => void
}

/**
 * Step 2 for a new table, "Check the columns": every column of the file with
 * its switch, name, type and samples; then Table name, Who can see and change
 * it, and Import N rows. docs/plans/2026-11-17-team-databases/interface.md → "6. Import"
 */
export const ImportColumnsStep = ({ maxRows, onHeadings, onStarted, proposal, source }: ImportColumnsStepProps) => {
  const { t } = useTranslation('tablesTransfer')
  const { t: common } = useTranslation('common')
  const card = useCardList()
  const start = useStartTableImport()
  const placeName = usePlaceName()
  const [drafts, setDrafts] = useState<ImportColumnDraft[]>(() => draftsFromProposal(proposal, placeName))
  const [find, setFind] = useState('')
  const [name, setName] = useState(() => tableNameFromFile(proposal.source.name))
  // An import started from a project's Tables makes that project's table unless the person widens it.
  const { projectId } = useTablesPaths()
  const [audience, setAudience] = useState<TableAudience>(
    projectId ? { kind: 'project', projectId } : { kind: 'team' })
  const [tried, setTried] = useState(false)
  const included = drafts.filter((draft) => draft.include).length
  const problems = draftProblems(drafts)
  const nameMissing = !name.trim()
  const projectMissing = audience.kind === 'project' && !audience.projectId

  const change = (sourceIndex: number, patch: Partial<ImportColumnDraft>) =>
    setDrafts((current) => current.map((draft) => draft.source === sourceIndex ? { ...draft, ...patch } : draft))
  const includeEvery = (include: boolean) => setDrafts((current) => current.map((draft) => ({ ...draft, include })))
  const submit = () => {
    setTried(true)
    if (included === 0 || problems.size > 0 || nameMissing || projectMissing) return
    start.mutate({ source, mapping: newTableMapping(drafts), name: name.trim(),
      projectId: audienceProjectId(audience) }, { onError: claimError, onSuccess: (started) => onStarted(started.id) })
  }
  const gettingReady = start.isPending && start.failureCount > 0
  const shown = drafts.filter((draft) => matchesFind(find, draft.label, draft.name))

  return (
    <section aria-labelledby="table-import-columns" className="grid gap-4" data-testid="import-columns">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]" id="table-import-columns">
        {t('import.columns.title')}
      </h2>
      <ImportReadLine proposal={proposal} />
      <ImportHeadingsSwitch checked={proposal.firstRowIsHeadings} disabled={start.isPending} onChange={onHeadings} />
      <ImportColumnTools find={find} included={included} onFind={setFind} total={drafts.length}>
        <button className="admin-button admin-button-secondary" onClick={() => includeEvery(true)} type="button">
          {t('import.columns.includeAll')}
        </button>
        <button className="admin-button admin-button-secondary" onClick={() => includeEvery(false)} type="button">
          {t('import.columns.includeNone')}
        </button>
      </ImportColumnTools>
      {tried && included === 0 ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('import.columns.noneIncluded')}</p>
      ) : null}
      <ul aria-label={t('import.columns.list')} className={card ? 'grid gap-3'
        : 'max-h-[min(60vh,36rem)] overflow-y-auto border-t border-[color:var(--sep)]'}>
        {shown.map((draft) => (
          <ImportColumnEditor card={card} draft={draft} key={draft.source}
            onChange={(patch) => change(draft.source, patch)}
            problem={tried ? problems.get(draft.source) : undefined} />
        ))}
      </ul>
      <div className="grid gap-4 sm:max-w-xl">
        <FormField error={tried && nameMissing ? common('required') : undefined} id="table-import-name"
          label={t('import.columns.tableName')} required>
          <Input autoComplete="off" maxLength={200} onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <TableAudienceField error={tried && projectMissing ? common('required') : undefined} onChange={setAudience}
          value={audience} />
      </div>
      {start.isError ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {importFailureMessage(start.error, maxRows)}
        </p>
      ) : null}
      {gettingReady ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">{t('import.progress.gettingReady')}</p>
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
