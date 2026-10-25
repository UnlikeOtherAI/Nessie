import { useTranslation } from 'react-i18next'
import type { TaskSetOutput, TaskSetSource } from '@nessie/schemas'
import { FormField } from '../../shared/FormField'
import { Select, Textarea } from '../../shared/FormControls'
import { KnowledgeDocumentPicker } from '../knowledge/KnowledgeDocumentPicker'
import { SwitchRow } from '../../shared/SwitchRow'

export const TaskSetOutputFields = ({ value, source, onChange, columnsText, onColumnsTextChange }: {
  columnsText: string
  onColumnsTextChange: (text: string) => void
  source?: TaskSetSource | null
  value: TaskSetOutput
  onChange: (output: TaskSetOutput) => void
}) => {
  const { t } = useTranslation('taskSets')
  return (
  <div className="grid gap-4">
    <FormField label={t('output.saveAs')}>
      <Select onChange={(event) => {
        const kind = event.target.value
        if (kind === 'journal') onChange({ kind })
        if (kind === 'documents') onChange({ kind, spaceId: '', format: 'text' })
        if (kind === 'spreadsheet') onChange({ kind, spaceId: '', fields: {} })
      }} value={value.kind}>
        <option value="journal">{t('output.journal')}</option>
        <option value="documents">{t('output.documents')}</option>
        <option value="spreadsheet">{t('output.spreadsheet')}</option>
      </Select>
    </FormField>
    {value.kind !== 'journal' ? <KnowledgeDocumentPicker label={t('output.folder')} mode="folder"
      onSelect={({ spaceId, page }) => onChange({ ...value, spaceId, parentId: page?.id })}
      selectedId={value.parentId} selectedSpaceId={value.spaceId} /> : null}
    {value.kind === 'documents' ? <FormField label={t('output.format')}>
      <Select onChange={(event) => onChange({ ...value, format: event.target.value as 'text' | 'jsonl' })}
        value={value.format}>
        <option value="text">{t('output.text')}</option>
        <option value="jsonl">{t('output.jsonl')}</option>
      </Select>
    </FormField> : null}
    {value.kind === 'spreadsheet' ? <SwitchRow checked={Boolean(value.appendToSource)}
      description={t('output.originalHelp')}
      disabled={!value.appendToSource && !(source?.format === 'xlsx' && source.selection.sheet && source.selection.headerRow)}
      label={t('output.originalColumns')} onChange={appendToSource => onChange({ ...value, appendToSource })} /> : null}
    {value.kind === 'spreadsheet' ? <FormField help={t('output.columnsHelp')}
      label={t('output.resultColumns')}>
      <Textarea onChange={(event) => onColumnsTextChange(event.target.value)}
        placeholder={'Summary = summary\nWebsite = website'} rows={4} value={columnsText} />
    </FormField> : null}
    <p className="text-xs text-[color:var(--tx3)]">
      {t('output.retention')}
    </p>
  </div>
  )
}
