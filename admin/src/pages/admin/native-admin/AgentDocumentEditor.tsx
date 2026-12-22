import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnowledge } from '../../../components/features/knowledge/KnowledgeProvider'
import { newPageDraftIdentity, usePageSubmission } from '../../../components/features/knowledge/PageEditor'
import type { PageFormValues } from '../../../components/features/knowledge/PageEditorForm'
import { usePageAutosave } from '../../../components/features/knowledge/usePageAutosave'
import { usePublishKnowledgePage, type KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { draftKey } from '../../../hooks/useDraft'
import { isKnowledgeHtml } from '../../../lib/knowledge-body'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'

function useDocumentFields() {
  const { t } = useTranslation('knowledgeContent')
  return (id: string, values: PageFormValues, change: (patch: Partial<PageFormValues>) => void,
    error?: string, disabled = false): AdminItem[] => [
      textField(id + '-title', t('documentTitle'), values.title, title => change({ title }), { error, disabled }),
      textField(id + '-body', isKnowledgeHtml(values.body) ? t('documentBody') : t('markdownSource'),
        values.body, body => change({ body }), { kind: 'area', disabled }),
      textField(id + '-labels', t('labels'), values.labels, labels => change({ labels }), { disabled }),
    ]
}

export function NewDocument({ frame, parentId }: { frame: AccountFrame; parentId: string | null }) {
  const { t } = useTranslation('knowledgeContent')
  const { editor, selectedSpaceId, selectedSpace, pages, savePage, savePending } = useKnowledge()
  const fields = useDocumentFields()
  const { values, patchDraft, titleError, formError, isSaving, isDraftSaving, isPrimarySaving, save } =
    usePageSubmission({ mode: 'create', spaceId: selectedSpaceId, onSubmit: savePage, pending: savePending,
      parentPageId: parentId, initialTitle: editor?.mode === 'create' ? editor.initialTitle : undefined,
      storageKey: draftKey('kb-page', newPageDraftIdentity(selectedSpaceId, parentId)) })
  const items: AdminItem[] = [
    pick('location', t('location'), values.parentPageId ?? 'root', [
      { value: 'root', label: selectedSpace?.name ?? t('documents') },
      ...pages.filter(page => page.kind === 'folder' && page.spaceId === selectedSpaceId && !page.publishedReadOnly)
        .map(page => ({ label: page.title, value: page.id })),
    ], id => { if (!isSaving) patchDraft({ parentPageId: id === 'root' ? null : id }) }),
    ...fields('new-doc', values, patchDraft, titleError, isSaving),
    textField('comment', t('changeComment'), values.changeComment, changeComment => patchDraft({ changeComment }),
      { disabled: isSaving }),
  ]
  if (formError) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: formError })
  items.push({ id: 'draft', kind: 'button', label: t(isDraftSaving ? 'saving' : 'saveDraft'),
    disabled: isSaving, run: () => void save(false) },
  { id: 'publish', kind: 'button', label: t(isPrimarySaving ? 'saving' : 'publish'),
    primary: true, disabled: isSaving, run: () => void save(true) })
  return <AdminContent {...frame} items={items} />
}

export function EditDocument({ frame, page }: { frame: AccountFrame; page: KnowledgePageRecord }) {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const { closeEditor } = useKnowledge()
  const { change, conflict, reloading, replacement, retry, seal, state, titleError, values } =
    usePageAutosave({ page, labelsEditable: true })
  const fields = useDocumentFields()
  const publish = usePublishKnowledgePage()
  const [comment, setComment] = useState('')
  // Retire local keystrokes from both native renderers when the server replaces
  // a refused edit. Ordinary autosaves must preserve field identity and focus.
  const identity = replacement ? page.id + '-' + replacement : page.id
  const items = fields(identity, values, change, titleError, publish.isPending || reloading)
  if (conflict || state === 'failed') {
    items.push({ id: 'failed', kind: 'notice', tone: 'danger',
      label: common(conflict ? 'autosave.conflict' : 'autosave.failed') })
    if (!conflict) items.push({ id: 'retry', kind: 'button', label: common('autosave.retry'), run: retry })
  } else if (state === 'saving' || state === 'saved') {
    items.push({ id: 'state', kind: 'notice', label: common('autosave.' + state) })
  }
  const disabled = !values.title.trim() || conflict || publish.isPending
  items.push(textField('version-comment', t('nameVersionTitle'), comment, setComment,
    { placeholder: t('versionNameExample') }),
  { id: 'name', kind: 'button', label: t('nameVersionSubmit'), disabled: disabled || !comment.trim(),
    run: () => seal({ changeComment: comment.trim(), then: () => setComment('') }) })
  if (publish.isError) items.push({ id: 'publish-error', kind: 'notice', label: common('forms.actionFailed'), tone: 'danger' })
  if (page.status !== 'published') items.push({ id: 'publish', kind: 'button', label: t('publish'), primary: true,
    disabled, run: () => seal({ then: saved => {
      if (saved.latestVersion && saved.id === page.id) publish.mutate({ pageId: saved.id,
        revision: saved.revision, expectedVersionId: saved.latestVersion.id }, { onSuccess: closeEditor })
    } }) })
  return <AdminContent {...frame} items={items} />
}
