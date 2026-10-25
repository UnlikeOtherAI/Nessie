import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { TaskSetSource } from '@nessie/schemas'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { KnowledgeDocumentPicker } from '../knowledge/KnowledgeDocumentPicker'
import { taskSetDocumentPath } from './presentation'

const formats: TaskSetSource['format'][] = ['csv', 'tsv', 'xlsx', 'sqlite', 'json', 'jsonl']

export const TaskSetSourceFields = ({ value, onChange, fieldsText, onFieldsTextChange }: {
  fieldsText: string
  onFieldsTextChange: (text: string) => void
  value: TaskSetSource | null
  onChange: (source: TaskSetSource | null) => void
}) => {
  const { t } = useTranslation('taskSets')
  const sourcePage = useKnowledgePage(value?.pageId)
  const title = sourcePage.data?.id === value?.pageId ? sourcePage.data?.title : undefined
  const selection = value?.selection ?? {}
  const setSelection = (patch: Partial<TaskSetSource['selection']>) => {
    if (value) onChange({ ...value, selection: { ...selection, ...patch } })
  }
  return (
    <div className="grid gap-4">
      <p className="text-sm text-[color:var(--tx2)]">
        {t('source.intro')}
      </p>
      <KnowledgeDocumentPicker label={t('source.inputFile')} mode="file" onSelect={({ page }) => {
        if (!page?.latestVersion) return
        const extension = page.title.split('.').pop()?.toLowerCase()
        const format = page.kind === 'spreadsheet' ? 'xlsx' : formats.find((candidate) => candidate === extension) ?? 'csv'
        onChange({ kind: 'document', pageId: page.id, versionId: page.latestVersion.id, format, selection: {} })
      }} selectedId={value?.pageId}
        selectedSpaceId={sourcePage.data?.id === value?.pageId ? sourcePage.data?.spaceId : undefined} />
      {value ? <>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <Link className="text-[color:var(--accent)] underline" to={taskSetDocumentPath(value.pageId)}>
            {title ?? t('source.openInput')}
          </Link>
          <button className="admin-button admin-button-secondary" onClick={() => onChange(null)} type="button">
            {t('source.manual')}
          </button>
        </div>
        <p className="text-xs text-[color:var(--tx3)]">{t('source.pinned')}</p>
        <FormField label={t('source.format')}>
          <Select onChange={(event) => onChange({ ...value, format: event.target.value as TaskSetSource['format'] })}
            value={value.format}>
            {formats.map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}
          </Select>
        </FormField>
        {value.format === 'xlsx' ? <FormField help={t('source.worksheetHelp')} label={t('source.worksheet')}>
          <Input onChange={(event) => setSelection({ sheet: event.target.value || undefined })} value={selection.sheet ?? ''} />
        </FormField> : null}
        {value.format === 'sqlite' ? <FormField label={t('source.table')} required>
          <Input onChange={(event) => setSelection({ table: event.target.value || undefined })} value={selection.table ?? ''} />
        </FormField> : null}
        {value.format === 'json' ? <FormField help={t('source.recordPathHelp')} label={t('source.recordPath')}>
          <Input onChange={(event) => setSelection({ recordPath: event.target.value || undefined })}
            placeholder={t('source.recordExample')} value={selection.recordPath ?? ''} />
        </FormField> : null}
        {['csv', 'tsv', 'xlsx'].includes(value.format) ? <FormField label={t('source.headerRow')}
          help={t('source.headerHelp')}>
          <Input min={1} onChange={(event) => {
            setSelection({ headerRow: event.target.value ? Number(event.target.value) : undefined })
          }} type="number" value={selection.headerRow ?? ''} />
        </FormField> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField help={t('source.firstHelp')} label={t('source.firstRow')}>
            <Input min={1} onChange={(event) => {
              setSelection({ firstRow: event.target.value ? Number(event.target.value) : undefined })
            }}
              type="number" value={selection.firstRow ?? ''} />
          </FormField>
          <FormField help={t('source.lastHelp')} label={t('source.lastRow')}>
            <Input min={1} onChange={(event) => {
              setSelection({ lastRow: event.target.value ? Number(event.target.value) : undefined })
            }}
              type="number" value={selection.lastRow ?? ''} />
          </FormField>
        </div>
        <FormField help={t('source.keyHelp')} label={t('source.keyField')}>
          <Input onChange={(event) => setSelection({ keyField: event.target.value || undefined })} value={selection.keyField ?? ''} />
        </FormField>
        <FormField help={t('source.fieldsHelp')}
          label={t('source.inputFields')}>
          <Textarea onChange={(event) => onFieldsTextChange(event.target.value)} rows={3} value={fieldsText} />
        </FormField>
      </> : <Link className="text-sm text-[color:var(--accent)] underline" to="/knowledge-base">
        {t('source.upload')}
      </Link>}
    </div>
  )
}
