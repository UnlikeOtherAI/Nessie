import { useTranslation } from 'react-i18next'
import type { TaskSetOutput } from '@nessie/schemas'
import { FormField } from '../../shared/FormField'
import { Select, Textarea } from '../../shared/FormControls'
import { TaskSetDocumentPicker } from './TaskSetDocumentPicker'

export const TaskSetOutputFields = ({ value, onChange, columnsText, onColumnsTextChange }: {
  columnsText: string
  onColumnsTextChange: (text: string) => void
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
        <option value="journal">Results in this batch job</option>
        <option value="documents">Files in Documents</option>
        <option value="spreadsheet">A new Excel spreadsheet</option>
      </Select>
    </FormField>
    {value.kind !== 'journal' ? <TaskSetDocumentPicker label={t('output.folder')} mode="folder"
      onSelect={({ spaceId, page }) => onChange({ ...value, spaceId, parentId: page?.id })}
      selectedId={value.parentId} selectedSpaceId={value.spaceId} /> : null}
    {value.kind === 'documents' ? <FormField label={t('output.format')}>
      <Select onChange={(event) => onChange({ ...value, format: event.target.value as 'text' | 'jsonl' })}
        value={value.format}>
        <option value="text">{t('output.text')}</option>
        <option value="jsonl">{t('output.jsonl')}</option>
      </Select>
    </FormField> : null}
    {value.kind === 'spreadsheet' ? <FormField help="One output column per line: column name = result field. The model must return these fields."
      label="Result columns">
      <Textarea onChange={(event) => onColumnsTextChange(event.target.value)}
        placeholder={'Summary = summary\nWebsite = website'} rows={4} value={columnsText} />
    </FormField> : null}
    <p className="text-xs text-[color:var(--tx3)]">
      {t('output.retention')}
    </p>
  </div>
  )
}
