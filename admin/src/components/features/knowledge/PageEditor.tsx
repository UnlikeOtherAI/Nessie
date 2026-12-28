import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  KnowledgePageRecord,
  SavePageInput,
} from '../../../facades/knowledge/hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { FormError } from '../../shared/FormActions'
import { KnowledgePane } from './KnowledgePane'
import { PageAutosaveEditor } from './PageAutosaveEditor'
import { PageEditorChrome } from './PageEditorChrome'
import { documentTitleIssue, splitLabels, type PageFormValues } from './PageEditorForm'
import type { PageSaveAttempt } from './page-save-attempt'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { readPageCreationRecovery, type PageCreationRecovery } from '../../../facades/knowledge/page-creation-recovery-state'

// One unsent page edit. Kept whole so leaving the editor loses nothing,
// including where a new page will sit in the hierarchy.
type PageDraft = PageFormValues & {
  baseRevision?: number
  recoveredText?: string
  creation?: PageCreationRecovery
}

// Recovery acknowledgements are bookkeeping, not a newer authored edit.
const authoredDraftSignature = (draft: PageDraft): string => JSON.stringify([
  draft.body, draft.changeComment, draft.labels, draft.labelInput ?? '', draft.parentPageId, draft.title,
])

type PageEditorProps = {
  /**
   * An existing document saves as it is typed (`PageAutosaveEditor`); a new
   * page, and a scope whose writer takes whole submissions, keep the submit.
   */
  autosave?: boolean
  screen?: boolean
  hideNavigation?: boolean
  /** The owning document scope may require literal Markdown and have no labels. */
  bodyFormat?: 'markdown'
  createAction?: 'publish' | 'save'
  labelsEditable?: boolean
  /** Platform documents can be moved; ordinary Documents keep their existing editor scope. */
  locationEditable?: boolean
  editorTitle?: string
  draftIdentity?: string
  revisionGuard?: { changed: string; reload: string; recovered: string }
  errorMessage?: (error: unknown) => string
  submissionError?: string
  // Prefills the title in 'create' mode — used when the editor is opened from
  // an unresolved wikilink's "create this page?" confirmation.
  initialTitle?: string
  mode: 'create' | 'edit'
  onBack?: () => void
  onCancel: () => void
  onSubmit: (input: SavePageInput, publish?: boolean, attempt?: PageSaveAttempt) => Promise<void>
  page?: KnowledgePageRecord | null
  pages: KnowledgePageRecord[]
  parentPageId?: string | null
  pending?: boolean
  spaceId?: string
  spaceName: string
}

export const newPageDraftIdentity = (spaceId?: string, parentPageId?: string | null) =>
  spaceId ? JSON.stringify(['new', spaceId, parentPageId ?? null]) : undefined

export const PageEditor = (props: PageEditorProps) => {
  const { spaceId, parentPageId, draftIdentity, page, mode } = props
  const newDraftIdentity = newPageDraftIdentity(spaceId, parentPageId)
  const storageKey = draftKey('kb-page', draftIdentity ?? page?.id ?? newDraftIdentity)
  if (props.autosave && mode === 'edit' && page && page.kind !== 'spreadsheet') {
    return <PageAutosaveEditor bodyFormat={props.bodyFormat} editorTitle={props.editorTitle}
      hideNavigation={props.hideNavigation} key={page.id}
      labelsEditable={props.labelsEditable ?? true} onBack={props.onBack} onDone={props.onCancel}
      page={page} pages={props.pages} screen={props.screen} spaceName={props.spaceName} />
  }
  return <PageEditorSession {...props} key={`${mode}:${storageKey ?? 'none'}`} storageKey={storageKey} />
}

export const usePageSubmission = ({
  createAction = 'publish', errorMessage, initialTitle, locationEditable = false, mode, onSubmit,
  page, parentPageId, pending, revisionGuard, spaceId, storageKey,
}: Pick<PageEditorProps, 'createAction' | 'errorMessage' | 'initialTitle' | 'locationEditable' | 'mode' |
  'onSubmit' | 'page' | 'parentPageId' | 'pending' | 'revisionGuard' | 'spaceId'> & { storageKey: string | null }) => {
  const { t } = useTranslation('knowledgeContent')
  const [titleError, setTitleError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | undefined>()
  const [pendingAction, setPendingAction] = useState<'draft' | 'publish' | null>(null)
  const submitting = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const covered = useOverlayLayerCovered()
  const coveredRef = useRef(covered)
  coveredRef.current = covered

  // The page as stored — the draft's baseline, so opening a page and leaving
  // it untouched stores nothing. Summary is deliberately not an authoring
  // field: existing summaries remain API/search metadata, not page furniture.
  const baseline = useMemo<PageDraft>(
    () => ({
      ...(revisionGuard && page ? { baseRevision: page.revision } : {}),
      body: page?.latestVersion?.body ?? '',
      changeComment: '',
      labels: page?.labels.join(', ') ?? '',
      labelInput: '',
      parentPageId: mode === 'create' ? parentPageId ?? null : page?.parentPageId ?? null,
      title: page?.title ?? initialTitle ?? '',
    }),
    [initialTitle, mode, page, parentPageId, revisionGuard],
  )

  // Drafts (docs/navigation/overview.md → "Drafts"): keyed by the page, so
  // navigating away mid-write keeps the words. This editor is the submitting
  // one — a new page, whose creation recovery needs the durable local draft,
  // and a scope whose writer takes whole submissions. An existing Documents
  // page autosaves instead (`PageAutosaveEditor`).
  const pageDraft = useDraft<PageDraft>(storageKey, {
    initial: baseline,
    local: { protectOtherTabs: !!revisionGuard },
  })
  const { body, changeComment, labels, parentPageId: draftParentPageId, title } = pageDraft.draft
  const setDraft = pageDraft.setDraft
  const patchDraft = useCallback(
    (patch: Partial<PageDraft>) => {
      if (patch.title !== undefined && titleError) {
        const issue = documentTitleIssue(patch.title)
        setTitleError(issue ? t(issue) : undefined)
      }
      setDraft((current) => ({ ...current, ...patch }))
    },
    [setDraft, t, titleError],
  )
  const committedLabels = splitLabels(labels)
  // Drafts predating revision tracking are unverified too. Loading the current
  // server copy leaves the old words available to copy until a successful save.
  const conflict = !!revisionGuard && !!page && pageDraft.draft.baseRevision !== page.revision
  const reload = () => {
    if (!conflict) return
    const local = pageDraft.readDraft()
    const recoveredText = [local.title, local.body, local.changeComment, local.recoveredText]
      .filter(Boolean).join('\n\n')
    setDraft({ ...baseline, recoveredText })
  }
  const labelInput = pageDraft.draft.labelInput ?? ''

  useEffect(() => {
    setTitleError(undefined)
    setFormError(undefined)
  }, [page, initialTitle])

  const save = async (publish = true) => {
    if (submitting.current || pending || conflict) return
    const shouldPublish = mode === 'create' && createAction === 'publish' && publish
    const issue = documentTitleIssue(title)
    if (issue) {
      setTitleError(t(issue))
      return
    }
    setTitleError(undefined)
    setFormError(undefined)
    submitting.current = true
    setPendingAction(shouldPublish ? 'publish' : 'draft')
    const submitted = authoredDraftSignature(pageDraft.readDraft())
    let ownsEditor = () => true
    const ownsCurrentDraft = () => mounted.current && !coveredRef.current && ownsEditor()
      && authoredDraftSignature(pageDraft.readDraft()) === submitted
    const baseRevision = pageDraft.readDraft().baseRevision
    const attempt: PageSaveAttempt = {
      baseRevision,
      acknowledgeRevision: next => {
        if (!mounted.current || !ownsEditor() || coveredRef.current || baseRevision === undefined
          || pageDraft.readDraft().baseRevision !== baseRevision || next <= baseRevision) return
        patchDraft({ baseRevision: next })
      },
      bindEditorOwner: (guard) => { ownsEditor = guard },
      completeDraft: () => {
        if (!ownsCurrentDraft()) return false
        pageDraft.clear()
        return true
      },
      ownsCurrentDraft,
    }
    try {
      const input: SavePageInput = {
        title: title.trim(),
        labels: [...committedLabels, ...splitLabels(labelInput)],
        body,
        changeComment: changeComment.trim() || null,
        parentPageId: mode === 'create' || locationEditable ? draftParentPageId : undefined,
      }
      if (mode === 'create' && spaceId) {
        const creation = readPageCreationRecovery(pageDraft.readDraft().creation)
          ?? { key: crypto.randomUUID(), originalInput: input }
        patchDraft({ creation })
        await pageDraft.flush({ requireLocal: true })
        attempt.creation = creation
      }
      await onSubmit(input, shouldPublish, attempt)
      attempt.completeDraft()
    } catch (error) {
      setFormError(errorMessage?.(error) ?? toFormErrors(error).formError ?? t('saveError'))
    } finally {
      submitting.current = false
      if (mounted.current) setPendingAction(null)
    }
  }

  const isCreatePublish = mode === 'create' && createAction === 'publish'
  const isSaving = Boolean(pending || pendingAction !== null)
  const isDraftSaving = isSaving && pendingAction === 'draft'
  const isPrimarySaving = isCreatePublish ? (isSaving && pendingAction !== 'draft') : isSaving

  return { conflict, reload, formError, isCreatePublish, isDraftSaving, isPrimarySaving, isSaving,
    patchDraft, save, titleError, values: pageDraft.draft }
}

const PageEditorSession = ({
  bodyFormat,
  createAction = 'publish',
  errorMessage,
  submissionError,
  revisionGuard,
  initialTitle,
  labelsEditable = true,
  locationEditable = false,
  editorTitle,
  mode,
  hideNavigation = false,
  onBack,
  onCancel,
  onSubmit,
  page,
  pages,
  parentPageId,
  pending,
  spaceName,
  screen = false,
  spaceId,
  storageKey,
}: PageEditorProps & { storageKey: string | null }) => {
  const { t } = useTranslation('knowledgeContent')
  const formId = useId()
  const publishOnCreate = useRef(true)
  const { conflict, reload, formError, isCreatePublish, isDraftSaving, isPrimarySaving, isSaving,
    patchDraft, save, titleError, values } = usePageSubmission({
      createAction, errorMessage, initialTitle, locationEditable, mode, onSubmit,
      page, parentPageId, pending, revisionGuard, spaceId, storageKey,
    })
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const publish = publishOnCreate.current
    publishOnCreate.current = true
    void save(publish)
  }

  const actions: PageHeaderAction[] = [
    {
      id: 'cancel-page-edit',
      label: t('cancel'),
      onSelect: onCancel,
      priority: 50,
    },
    {
      disabled: isSaving,
      form: formId,
      id: 'save-page',
      label: isPrimarySaving
        ? t('saving')
        : isCreatePublish
          ? t('publish')
          : t(page?.kind === 'folder' ? 'save' : 'saveVersion'),
      onSelect: () => { publishOnCreate.current = true },
      primary: true,
      priority: 100,
      submit: true,
    },
  ]

  if (conflict && revisionGuard) {
    actions[1] = { id: 'reload-current-page', label: revisionGuard.reload, onSelect: reload,
      disabled: isSaving, primary: true, priority: 100 }
  }

  if (isCreatePublish) {
    actions.splice(1, 0, {
      disabled: isSaving,
      form: formId,
      id: 'save-page-draft',
      label: isDraftSaving ? t('saving') : t('saveDraft'),
      onSelect: () => {
        publishOnCreate.current = false
        const form = document.getElementById(formId)
        if (form instanceof HTMLFormElement) form.requestSubmit()
      },
      priority: 90,
    })
  }

  // A spreadsheet is edited in its grid, never here. This is not defensive
  // tidiness: the body a rich-text save writes is the field a workbook uses for
  // its *text projection* (what search and embeddings read), so letting the
  // editor open on one would overwrite a derived field with prose and leave the
  // workbook behind it untouched and disagreeing with it.
  if (page?.kind === 'spreadsheet') {
    return (
      <KnowledgePane shareDocument={page} hideNavigation={hideNavigation}
        onBack={onBack} screen={screen} title={page.title}>
        <div className="p-6">
          <FormError>{t('spreadsheetEditorNotice')}</FormError>
        </div>
      </KnowledgePane>
    )
  }

  return (
    <form className="h-full" id={formId} onSubmit={submit}>
      <PageEditorChrome
        actions={actions}
        bodyFormat={bodyFormat}
        formError={conflict ? revisionGuard?.changed : formError ?? submissionError}
        recoveredText={revisionGuard && values.recoveredText
          ? { label: revisionGuard.recovered, body: values.recoveredText } : undefined}
        formId={formId}
        hideNavigation={hideNavigation}
        labelsEditable={labelsEditable}
        locationEditable={mode === 'create' || locationEditable}
        onBack={onBack}
        onChange={patchDraft}
        page={page}
        pages={pages}
        screen={screen}
        showChangeComment
        showLocation={mode === 'edit'}
        spaceName={spaceName}
        title={editorTitle ?? (mode === 'create' ? t('newDocument') : t('editDocument'))}
        titleError={titleError}
        values={values}
      />
    </form>
  )
}
