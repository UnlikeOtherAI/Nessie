import { useState } from 'react'
import { useDocumentTriggerFields } from '../../../components/features/triggers/DocumentTriggerFields'
import {
  DOCUMENT_TRIGGER_MAX_LABELS, DOCUMENT_TRIGGER_MAX_PAGES, spaceNarrowerThanChannel,
} from '../../../components/features/triggers/document-trigger-form'
import { formatQuietWindow } from '../../../components/features/triggers/document-trigger-presentation'
import { pick, textField } from './AdminFields'
import { type TriggerPanel } from './TriggerFields'
import { TriggerSheet } from './TriggerSheet'

export function DocumentFields(panel: TriggerPanel) {
  const { form, setForm, targetChannel, edit, fieldErrors } = panel.editor
  const data = useDocumentTriggerFields({ form, setForm, projectId: targetChannel?.projectId ?? null })
  const { t, state, options, spaceOptions, pageLabel, keepPages, quiet } = data
  const [draft, setDraft] = useState('')
  const [pageFilter, filterPages] = useState('')
  const patch: typeof data.patch = next => {
    edit.touchNative(next.instructions !== undefined || next.quietSeconds !== undefined)
    data.patch(next)
  }
  const items = [...panel.items]
  const error = (field: string) => {
    const label = fieldErrors[field]
    if (label) items.push({ id: 'error-' + field, kind: 'notice', label, tone: 'danger' })
  }
  const spaces = spaceOptions.filter(space => space.id === state.spaceId || !spaceNarrowerThanChannel(space))
  items.push(pick('space', t('document.space'), state.spaceId, spaces.map(space => ({
    value: space.id, label: [space.name, spaceNarrowerThanChannel(space)].filter(Boolean).join(' · '),
  })), spaceId => { filterPages(''); patch({ folderPageId: '', pageIds: [], spaceId }) }, t('document.noSpace')),
  { id: 'space-help', kind: 'notice', label: t('document.spaceAudienceHelp') })
  error('spaceId')
  items.push(pick('folder', t('document.folder'), state.folderPageId, [
    { value: '', label: t('document.wholeSpace') }, ...options.folders.map(row => ({ value: row.id, label: row.label })),
  ], folderPageId => patch({ folderPageId, pageIds: keepPages({ folderPageId, kinds: state.kinds }) })),
  { id: 'folder-help', kind: 'notice', label: t('document.folderHelp') })
  error('folderPageId')
  items.push(textField('page-filter', t('document.pages'), pageFilter, filterPages, {
    detail: t('document.pagesHelp', { max: DOCUMENT_TRIGGER_MAX_PAGES }),
    placeholder: t(state.folderPageId ? 'document.everyPageFolder' : 'document.everyPageSpace'),
  }))
  const query = pageFilter.trim().toLocaleLowerCase()
  const matching = options.pages.filter(page => !query || page.label.toLocaleLowerCase().includes(query))
  const available = [...new Set([...state.pageIds, ...matching.map(row => row.id)])]
  for (const id of available) {
    const checked = state.pageIds.includes(id)
    items.push({ id: 'page-' + id, kind: 'switchRow', label: pageLabel.get(id) ?? t('document.unlistedPage'), checked,
      run: !checked && state.pageIds.length >= DOCUMENT_TRIGGER_MAX_PAGES ? undefined
        : () => patch({ pageIds: checked ? state.pageIds.filter(key => key !== id) : [...state.pageIds, id] }) })
  }
  error('pageIds')
  const full = state.labels.length >= DOCUMENT_TRIGGER_MAX_LABELS
  const label = draft.trim()
  items.push(textField('label', t('document.labels'), draft, setDraft, {
    detail: t('document.labelsHelp'), placeholder: t('document.anyLabel'), disabled: full,
  }))
  if (label && !state.labels.includes(label)) items.push({ id: 'add-label', kind: 'button', disabled: full,
    label: t('document.watchLabel', { label }), run: () => { patch({ labels: [...state.labels, label] }); setDraft('') } })
  for (const name of new Set([...state.labels, ...options.labels])) {
    const checked = state.labels.includes(name)
    items.push({ id: 'label-' + name, kind: 'switchRow', checked, label: name,
      run: !checked && full ? undefined : () => patch({
        labels: checked ? state.labels.filter(key => key !== name) : [...state.labels, name],
      }) })
  }
  error('labels')
  items.push({ id: 'kinds', kind: 'row', label: t('document.wakeTitle'), detail: t('document.spreadsheetHint') })
  for (const kind of ['document', 'file'] as const) {
    const checked = state.kinds.includes(kind)
    items.push({ id: 'kind-' + kind, kind: 'switchRow', checked, label: t('document.kinds.' + kind + '.label'),
      detail: t('document.kinds.' + kind + '.description'), run: () => {
        const kinds = checked ? state.kinds.filter(key => key !== kind) : [...state.kinds, kind]
        patch({ kinds, pageIds: keepPages({ folderPageId: state.folderPageId, kinds }) })
      } })
  }
  error('kinds')
  items.push(pick('fire', t('document.fireOnLabel'), state.fireOn, [
    { value: 'save', label: t('document.fireOn.save') }, { value: 'publish', label: t('document.fireOn.publish') },
  ] as const, fireOn => patch({ fireOn })),
  { id: 'edits', kind: 'switchRow', checked: state.includeAgentEdits, label: t('document.includeAgentEdits'),
    detail: t('document.includeAgentEditsHelp'), run: () => patch({ includeAgentEdits: !state.includeAgentEdits }) })
  error('fireOn')
  error('includeAgentEdits')
  items.push(textField('quiet', t('document.quietWindow'), state.quietSeconds, quietSeconds => patch({ quietSeconds }),
    { error: fieldErrors.quietSeconds, detail: t('document.quietHelp', {
      window: Number.isInteger(quiet) && quiet > 0 ? formatQuietWindow(quiet) : '',
    }) }),
  textField('instructions', t('document.instructions'), state.instructions, instructions => patch({ instructions }),
    { kind: 'area', placeholder: t('document.instructionsExample'), detail: t('document.instructionsHelp'),
      error: fieldErrors.instructions }))
  return <TriggerSheet {...panel} items={items} />
}
