import { useTranslation } from 'react-i18next'
import { Switch } from '../../../primitives/Switch'
import { Input, Select } from '../../../shared/FormControls'
import type { ColumnType } from '../grid/column-types'
import { typesFor, type ImportColumnDraft } from './import-mapping'

type ImportColumnEditorProps = {
  draft: ImportColumnDraft
  onChange: (patch: Partial<ImportColumnDraft>) => void
  problem: 'name' | 'repeated' | undefined
  /** A phone lists each column as a card: name, type and samples one under another. */
  card: boolean
}

/** The reason under a suggested type other than Text, saying what the type gives you. */
const useReason = (draft: ImportColumnDraft): string | null => {
  const { t } = useTranslation('tablesTransfer')
  if (draft.type !== draft.suggested || draft.reason === 'text') return null
  const choices = 'choices' in draft.options ? draft.options.choices.length : 0
  return t(`import.reason.${draft.reason}`, { count: choices })
}

/**
 * One file column in step 2: a switch to include it, its name (editable),
 * its type (the suggestion chosen) with the reason under it, and three of
 * its values. docs/plans/2026-11-17-team-databases/interface.md → "6. Import"
 */
export const ImportColumnEditor = ({ card, draft, onChange, problem }: ImportColumnEditorProps) => {
  const { t } = useTranslation('tablesTransfer')
  const { t: grid } = useTranslation('tablesGrid')
  const reason = useReason(draft)
  const name = draft.name || draft.heading
  const nameId = `import-column-${draft.source}`
  const problemText = problem ? t(problem === 'name' ? 'import.columns.nameMissing' : 'import.columns.nameRepeated')
    : null
  const toggle = (
    <Switch checked={draft.include} label={t('import.columns.include', { name })}
      onChange={(include) => onChange({ include })} />
  )
  const nameField = (
    <div className="grid gap-1">
      <Input aria-describedby={problemText ? `${nameId}-problem` : undefined} aria-invalid={Boolean(problemText)}
        aria-label={t('import.columns.name', { heading: draft.heading || name })} disabled={!draft.include}
        id={nameId} maxLength={200} onChange={(event) => onChange({ name: event.target.value })} value={draft.name} />
      {problemText ? (
        <span className="text-xs text-[color:var(--danger-text)]" id={`${nameId}-problem`}>{problemText}</span>
      ) : null}
    </div>
  )
  const typeField = (
    <div className="grid gap-1">
      <Select aria-label={t('import.columns.type', { name })} disabled={!draft.include}
        onChange={(event) => onChange({ type: event.target.value as ColumnType })} value={draft.type}>
        {typesFor(draft).map((type) => <option key={type} value={type}>{grid(`types.${type}.label`)}</option>)}
      </Select>
      {reason ? <span className="text-xs text-[color:var(--tx3)]">{reason}</span> : null}
    </div>
  )
  const samples = (
    <span className="min-w-0 truncate text-xs text-[color:var(--tx3)]" title={draft.samples.join(' · ')}>
      {draft.samples.length > 0 ? draft.samples.join(' · ') : t('import.columns.noSamples')}
    </span>
  )

  if (card) {
    return (
      <li className={`grid gap-3 rounded-[var(--surface-radius)] border border-[color:var(--sep)] p-3
        ${draft.include ? '' : 'opacity-60'}`} data-testid="import-column">
        <div className="flex min-h-11 items-center gap-3">
          {toggle}
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-[color:var(--tx)]">{draft.heading}</span>
        </div>
        {nameField}
        {typeField}
        {samples}
      </li>
    )
  }
  return (
    <li className={`grid grid-cols-[auto_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.4fr)] items-start gap-3
      border-b border-[color:var(--sep)] py-2 ${draft.include ? '' : 'opacity-60'}`} data-testid="import-column">
      <div className="flex min-h-11 items-center">{toggle}</div>
      {nameField}
      {typeField}
      <div className="flex min-h-11 items-center">{samples}</div>
    </li>
  )
}
