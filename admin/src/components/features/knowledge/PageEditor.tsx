import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from './knowledge-icons'
import { useTranslation } from 'react-i18next'
import type {
  KnowledgePageRecord,
  SavePageInput,
} from '../../../facades/knowledge/hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { FormError } from '../../shared/FormActions'
import { Pill } from '../../primitives/Pill'
import { KnowledgePane } from './KnowledgePane'
import { knowledgePageAncestors } from './page-ancestors'
import { isKnowledgeHtml } from '../../../lib/knowledge-body'
import { RichTextEditor } from './RichTextEditor'
import type { PageSaveAttempt } from './page-save-attempt'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { readPageCreationRecovery, type PageCreationRecovery } from '../../../facades/knowledge/page-creation-recovery-state'

// One unsent page edit. Kept whole so leaving the editor loses nothing,
// including where a new page will sit in the hierarchy.
type PageDraft = {
  creation?: PageCreationRecovery
  body: string
  changeComment: string
  labels: string
  labelInput?: string
  parentPageId: string | null
  title: string
}

// Recovery acknowledgements are bookkeeping, not a newer authored edit.
const authoredDraftSignature = (draft: PageDraft): string => JSON.stringify([
  draft.body, draft.changeComment, draft.labels, draft.labelInput ?? '', draft.parentPageId, draft.title,
])

type PageEditorProps = {
  /** The owning document scope may require literal Markdown and have no labels. */
  bodyFormat?: 'markdown'
  createAction?: 'publish' | 'save'
  labelsEditable?: boolean
  /** Platform documents can be moved; ordinary Documents keep their existing editor scope. */
  locationEditable?: boolean
  editorTitle?: string
  draftIdentity?: string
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

type ParentOption = { depth: number; page: KnowledgePageRecord }

const parentOptions = (pages: KnowledgePageRecord[]): ParentOption[] => {
  const folders = pages.filter((page) => page.kind === 'folder')
  const children = new Map<string | null, KnowledgePageRecord[]>()
  for (const page of folders) {
    const key = page.parentPageId ?? null
    children.set(key, [...(children.get(key) ?? []), page])
  }
  for (const siblings of children.values()) {
    siblings.sort((left, right) => left.position - right.position || left.title.localeCompare(right.title))
  }

  const result: ParentOption[] = []
  const visited = new Set<string>()
  const append = (parentId: string | null, depth: number) => {
    for (const page of children.get(parentId) ?? []) {
      if (visited.has(page.id)) continue
      visited.add(page.id)
      result.push({ depth, page })
      append(page.id, depth + 1)
    }
  }
  append(null, 0)
  // Corrupt or partially loaded ancestry must not make a valid folder disappear
  // from the location picker.
  for (const page of folders) {
    if (!visited.has(page.id)) result.push({ depth: 0, page })
  }
  return result
}

const splitLabels = (raw: string): string[] =>
  raw
    .split(',')
    .map((label) => label.trim())
    .filter(Boolean)

export const PageEditor = (props: PageEditorProps) => {
  const { spaceId, parentPageId, draftIdentity, page, mode } = props
  const newDraftIdentity = spaceId ? JSON.stringify(['new', spaceId, parentPageId ?? null]) : undefined
  const storageKey = draftKey('kb-page', draftIdentity ?? page?.id ?? newDraftIdentity)
  return <PageEditorSession {...props} key={`${mode}:${storageKey ?? 'none'}`} storageKey={storageKey} />
}

const PageEditorSession = ({
  bodyFormat,
  createAction = 'publish',
  errorMessage,
  submissionError,
  initialTitle,
  labelsEditable = true,
  locationEditable = false,
  editorTitle,
  mode,
  onBack,
  onCancel,
  onSubmit,
  page,
  pages,
  parentPageId,
  pending,
  spaceName,
  spaceId,
  storageKey,
}: PageEditorProps & { storageKey: string | null }) => {
  const { t } = useTranslation('knowledgeContent')
  const formId = useId()
  const titleErrorId = `${formId}-title-error`
  const [titleError, setTitleError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | undefined>()
  const publishOnCreate = useRef(true)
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
      body: page?.latestVersion?.body ?? '',
      changeComment: '',
      labels: page?.labels.join(', ') ?? '',
      labelInput: '',
      parentPageId: mode === 'create' ? parentPageId ?? null : page?.parentPageId ?? null,
      title: page?.title ?? initialTitle ?? '',
    }),
    [initialTitle, mode, page, parentPageId],
  )

  // Drafts (docs/navigation/overview.md → "Drafts"): keyed by the page, so navigating
  // away mid-rewrite keeps the words. Local only — every server save appends a
  // `KnowledgePageVersion`, so a debounced flush would turn one edit into
  // dozens of versions and bury the history the version panel exists for.
  // "Save version" therefore stays the deliberate act.
  const pageDraft = useDraft<PageDraft>(storageKey, {
    initial: baseline,
  })
  const { body, changeComment, labels, parentPageId: draftParentPageId, title } = pageDraft.draft
  const setDraft = pageDraft.setDraft
  const patchDraft = useCallback(
    (patch: Partial<PageDraft>) => setDraft((current) => ({ ...current, ...patch })),
    [setDraft],
  )
  const setBody = useCallback((next: string) => patchDraft({ body: next }), [patchDraft])
  const committedLabels = splitLabels(labels)
  const labelInput = pageDraft.draft.labelInput ?? ''
  const pageById = new Map(pages.map((candidate) => [candidate.id, candidate]))
  const location = [
    spaceName,
    ...knowledgePageAncestors(page ?? undefined, (id) => pageById.get(id)).map((ancestor) => ancestor.title),
    title || 'Untitled document',
  ].join(' / ')

  const updateLabelInput = (value: string) => {
    const parts = value.split(/[,\s]+/)
    if (parts.length === 1) {
      patchDraft({ labelInput: value })
      return
    }
    const complete = parts.slice(0, -1).filter(Boolean)
    patchDraft({
      labels: [...committedLabels, ...complete].join(', '),
      labelInput: parts.at(-1) ?? '',
    })
  }

  const removeLabel = (index: number) => {
    patchDraft({ labels: committedLabels.filter((_, position) => position !== index).join(', ') })
  }

  useEffect(() => {
    setTitleError(undefined)
    setFormError(undefined)
  }, [page, initialTitle])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting.current || pending) return
    const shouldPublish = mode === 'create' && createAction === 'publish' && publishOnCreate.current
    publishOnCreate.current = true
    if (!title.trim()) {
      setTitleError(t('titleRequired'))
      return
    }
    setTitleError(undefined)
    setFormError(undefined)
    submitting.current = true
    const submitted = authoredDraftSignature(pageDraft.readDraft())
    let ownsEditor = () => true
    const ownsCurrentDraft = () => mounted.current && !coveredRef.current && ownsEditor()
      && authoredDraftSignature(pageDraft.readDraft()) === submitted
    const attempt: PageSaveAttempt = {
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
    }
  }

  const actions: PageHeaderAction[] = [
    {
      id: 'cancel-page-edit',
      label: t('cancel'),
      onSelect: onCancel,
      priority: 50,
    },
    {
      disabled: pending,
      form: formId,
      id: 'save-page',
      label: pending
        ? t('saving')
        : mode === 'create' && createAction === 'publish'
          ? t('publish')
          : t(page?.kind === 'folder' ? 'save' : 'saveVersion'),
      onSelect: () => { publishOnCreate.current = true },
      primary: true,
      priority: 100,
      submit: true,
    },
  ]

  if (mode === 'create' && createAction === 'publish') {
    actions.splice(1, 0, {
      disabled: pending,
      form: formId,
      id: 'save-page-draft',
      label: pending ? t('saving') : t('saveDraft'),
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
      <KnowledgePane onBack={onBack} title={page.title}>
        <div className="p-6">
          <FormError>{t('spreadsheetEditorNotice')}</FormError>
        </div>
      </KnowledgePane>
    )
  }

  return (
    <form className="h-full" id={formId} onSubmit={submit}>
      <KnowledgePane
        bottomActions={actions}
        onBack={onBack}
        title={editorTitle ?? (mode === 'create' ? t('newDocument') : t('editDocument'))}
        titleAside={mode === 'edit' ? (
          <nav aria-label={t('documentLocation')} className="truncate text-sm text-[color:var(--tx3)]" title={location}>
            {location}
          </nav>
        ) : undefined}
      >
        <div className="h-full overflow-y-auto">
          <div className="kb-editor-body mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 py-10 sm:px-10 sm:py-14 lg:px-16">
            {mode === 'create' || locationEditable ? (
              <div className="mb-8 flex items-center gap-2 text-sm text-[color:var(--tx3)]">
                <span>{t('location')}</span>
                <span aria-hidden="true">/</span>
                <select
                  aria-label={t('folder')}
                  className="min-w-0 max-w-full bg-transparent font-medium text-[color:var(--tx2)] outline-none focus:text-[color:var(--tx)]"
                  onChange={(event) => patchDraft({ parentPageId: event.target.value || null })}
                  value={draftParentPageId ?? ''}
                >
                  <option value="">{spaceName}</option>
                  {parentOptions(pages).filter(({ page: parent }) => parent.id !== page?.id &&
                    !knowledgePageAncestors(parent, (id) => pageById.get(id)).some((item) => item.id === page?.id)
                  ).map(({ depth, page: parent }) => (
                    <option key={parent.id} value={parent.id}>
                      {`${'  '.repeat(depth + 1)}${parent.title}`}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <input
              aria-describedby={titleError ? titleErrorId : undefined}
              aria-invalid={Boolean(titleError) || undefined}
              aria-label={t('documentTitle')}
              autoFocus
              className="kb-document-title w-full border-none bg-transparent outline-none placeholder:text-[color:var(--tx3)]"
              onChange={(event) => patchDraft({ title: event.target.value })}
              placeholder={t('titlePlaceholder')}
              value={title}
            />
            {titleError ? (
              <p className="mt-2 text-sm text-[color:var(--danger-text)]" id={titleErrorId} role="alert">
                {titleError}
              </p>
            ) : null}

            <FormError className="mt-4">{formError ?? submissionError}</FormError>
            {page?.kind !== 'folder' ? <div className="mt-8 flex min-h-[28rem] flex-1 flex-col">
              {bodyFormat === 'markdown' || (page?.latestVersion?.body && !isKnowledgeHtml(page.latestVersion.body)) ? (
                <textarea
                  aria-label={t('markdownSource')}
                  className="min-h-[28rem] w-full flex-1 resize-y bg-transparent font-mono text-sm outline-none"
                  onChange={(event) => setBody(event.target.value)}
                  value={body}
                />
              ) : <RichTextEditor
                onChange={setBody}
                placeholder={t('editorPlaceholder')}
                value={body}
              />}
            </div> : null}

            {page?.kind !== 'folder' ? <div className="mt-10 grid gap-2 border-t border-[color:var(--sep)] py-5">
              {labelsEditable ? <div className="flex min-h-10 flex-wrap items-center gap-2 py-1">
                <svg
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[color:var(--tx3)]"
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-8.2-8.2A2 2 0 0 1 1.8 11V4a2 2 0 0 1 2-2h7a2 2 0 0 1 1.4.6l8.4 8.4a2 2 0 0 1 0 2.8Z" />
                  <circle cx="7" cy="7" r="1" />
                </svg>
                {committedLabels.map((label, index) => (
                  <Pill key={`${label}-${index}`} radius="chip" tone="muted" uppercase={false}>
                    {label}
                    <button
                      aria-label={t('removeLabel', { label })}
                      className="ml-1.5 rounded text-[color:var(--tx3)] hover:text-[color:var(--tx)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--accent)]"
                      onClick={() => removeLabel(index)}
                      type="button"
                    >
                      <KnowledgeGlyph icon={KNOWLEDGE_ICONS.x} />
                    </button>
                  </Pill>
                ))}
                <input
                  aria-label={t('labels')}
                  className="min-w-32 flex-1 border-none bg-transparent py-1 text-sm text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]"
                  id={`${formId}-labels`}
                  onChange={(event) => updateLabelInput(event.target.value)}
                  placeholder={committedLabels.length ? t('addAnotherLabel') : t('addLabels')}
                  value={labelInput}
                />
              </div> : null}
              <div className="flex items-center gap-3">
                <svg
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[color:var(--tx3)]"
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z" />
                  <path d="M8 10h9M8 14h6" />
                </svg>
                <input
                  aria-label={t('changeComment')}
                  className="min-w-0 flex-1 border-none bg-transparent py-2 text-sm text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]"
                  onChange={(event) => patchDraft({ changeComment: event.target.value })}
                  placeholder={t('changeCommentPlaceholder')}
                  value={changeComment}
                />
              </div>
            </div> : null}
          </div>
        </div>
      </KnowledgePane>
    </form>
  )
}
