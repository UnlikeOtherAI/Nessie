import { AGENT_STORE_CATEGORIES, type AgentStoreListingFields } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { AutosaveState } from '../../../hooks/useAutosave'
import type { AdminItem, FormValues } from '../../../lib/native-admin-presentation'
import { FIELD_LIMITS, type PublishFormProblem } from '../../../components/features/agent-store/publish/publish-view'

export function usePublishListing() {
  const { t } = useTranslation('agentStore')
  const { t: common } = useTranslation('common')
  const status = (save: { state: AutosaveState; retry: () => void }, error: string | null): AdminItem[] => {
    if (save.state === 'failed') return [
      { id: 'failed', kind: 'notice', label: error || common('autosave.failed'), tone: 'danger' },
      { id: 'retry', kind: 'button', label: common('autosave.retry'), run: save.retry },
    ]
    return [{ id: 'progress', kind: 'notice', label: common(save.state === 'idle' ? 'autosave.automatic'
      : save.state === 'saving' ? 'autosave.saving' : 'autosave.saved') }]
  }
  const fields = (form: string, listing: AgentStoreListingFields, version: number,
    problems: readonly PublishFormProblem[], change: (listing: AgentStoreListingFields) => void) => {
    const key = (name: string) => form + '-' + name
    const read = (values: FormValues): AgentStoreListingFields => ({
      category: listing.category, name: values[key('name')] ?? listing.name,
      role: values[key('role')] ?? listing.role, summary: values[key('summary')] ?? listing.summary,
      description: values[key('description')] ?? listing.description,
      changeNote: version >= 2 ? values[key('changeNote')] ?? listing.changeNote : null,
    })
    const field = (name: keyof typeof FIELD_LIMITS, label: string, detail?: string): AdminItem => ({
      id: key(name), form, label, detail, value: listing[name] ?? '', limit: FIELD_LIMITS[name],
      kind: name === 'description' || name === 'changeNote' ? 'area' : 'field',
      required: name !== 'role', error: name !== 'role' && problems.includes(name) ? t('publish.required') : undefined,
      run: (values: FormValues) => change(read(values)),
    })
    const items: AdminItem[] = [
      field('name', t('publish.fieldName')), field('role', t('publish.fieldRole')),
      field('summary', t('publish.fieldSummary'), t('publish.fieldSummaryHelp')),
      field('description', t('publish.fieldDescription'), t('publish.fieldDescriptionHelp')),
      { id: key('category'), kind: 'select', label: t('publish.fieldCategory'), selected: listing.category,
        choices: AGENT_STORE_CATEGORIES.map(category => ({ id: category, label: t(`category.${category}`),
          run: () => change({ ...listing, category }) })) },
    ]
    if (version >= 2) items.push(field('changeNote', t('publish.fieldChangeNote'), t('publish.fieldChangeNoteHelp')))
    return { read, items }
  }
  return { status, fields }
}
