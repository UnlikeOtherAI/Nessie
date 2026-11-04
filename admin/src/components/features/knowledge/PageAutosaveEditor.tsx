import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  useAutosaveKnowledgePage,
  usePublishKnowledgePage,
  type KnowledgePageRecord,
} from '../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { AUTOSAVE_REST_MS, useAutosave } from '../../../hooks/useAutosave'
import { useCollaborationPresence } from '../../shared/presence/useCollaborationPresence'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { PresenceStrip } from '../../shared/presence/PresenceStrip'
import { SaveStatus } from '../../shared/SaveStatus'
import { KnowledgePane } from './KnowledgePane'
import { PageEditorForm, pageLocation, splitLabels, type PageFormValues } from './PageEditorForm'
import { DocumentPresenceMarks } from './presence/DocumentPresenceMarks'
import { useDocumentAnchor } from './presence/useDocumentAnchor'
import { VersionNameDialog } from './VersionNameDialog'

/** A body is longer than a field: the server rewrites the open version, so it waits for a real pause. */
const BODY_REST_MS = 2_000

type Patch = {
  values: PageFormValues
  /** Seal what this write leaves: Publish, "Name this version…", leaving the editor. */
  version?: true
  changeComment?: string
  /** Runs with the saved page once this write lands — Publish publishes exactly that version. */
  then?: (saved: KnowledgePageRecord) => void
}

const valuesOf = (page: KnowledgePageRecord): PageFormValues => ({
  body: page.latestVersion?.body ?? '',
  changeComment: '',
  labels: page.labels.join(', '),
  labelInput: '',
  parentPageId: page.parentPageId ?? null,
  title: page.title,
})

const isRevisionConflict = (error: unknown): boolean =>
  error instanceof ApiClientError && error.code === 'KNOWLEDGE_PAGE_REVISION_CONFLICT'

/**
 * An open document saves as it is typed
 * (docs/standards/design-system.md → "Settings save as they change"). Each
 * save sends the whole page with the revision last read as `If-Match`; the
 * server collapses a sitting's saves into one version and mints it when the
 * person publishes, names a version, leaves, or stops for ten minutes
 * (`packages/knowledge/src/version-collapse.ts`). A save somebody else beat
 * reloads the page and the one status line says so.
 */
export const PageAutosaveEditor = ({
  bodyFormat,
  editorTitle,
  hideNavigation = false,
  labelsEditable,
  onBack,
  onDone,
  page,
  pages,
  screen = false,
  spaceName,
}: {
  bodyFormat?: 'markdown'
  editorTitle?: string
  hideNavigation?: boolean
  labelsEditable: boolean
  onBack?: () => void
  onDone: () => void
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  screen?: boolean
  spaceName: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const formId = useId()
  const queryClient = useQueryClient()
  const autosavePage = useAutosaveKnowledgePage()
  // A refused publication toasts through the app-wide default, as the reader's Publish does.
  const publishPage = usePublishKnowledgePage()
  const [values, setValues] = useState(() => valuesOf(page))
  const [titleError, setTitleError] = useState<string | undefined>()
  const [conflict, setConflict] = useState(false)
  const [naming, setNaming] = useState(false)
  const current = useRef(values)
  const revision = useRef(page.revision)
  // Something changed since the last sealing save, so leaving has a version to mint.
  const unsealed = useRef(false)
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const presence = useCollaborationPresence({
    canWrite: true,
    lane: 'own',
    location: useDocumentAnchor({ container: body, mode: 'editing' }),
    resourceId: page.id,
    surface: 'document',
  })

  const send = useCallback(async (patch: Patch) => {
    const { title, body, labels } = patch.values
    if (!title.trim()) return
    const saved = await autosavePage.mutateAsync({
      pageId: page.id,
      revision: revision.current,
      title: title.trim(),
      version: patch.version === true,
      ...(page.kind === 'folder' ? {} : { body }),
      ...(labelsEditable ? { labels: splitLabels(labels) } : {}),
      ...(patch.changeComment ? { changeComment: patch.changeComment } : {}),
    })
    revision.current = saved.revision
    patch.then?.(saved)
  }, [autosavePage, labelsEditable, page.id, page.kind])
  const { flush, retry, save, saveAfterRest, state } = useAutosave<Patch>(send, (_patch, error) => {
    if (!isRevisionConflict(error)) return
    setConflict(true)
    void queryClient.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
  })

  // A refused save reloads what the server holds: the reloaded page replaces the edits it beat.
  useEffect(() => {
    if (!conflict || page.revision === undefined || page.revision === revision.current) return
    revision.current = page.revision
    current.current = valuesOf(page)
    setValues(current.current)
  }, [conflict, page])

  const change = useCallback((patch: Partial<PageFormValues>) => {
    const next = { ...current.current, ...patch }
    current.current = next
    setValues(next)
    setConflict(false)
    if (Object.keys(patch).every((key) => key === 'labelInput')) return
    if (!next.title.trim()) {
      setTitleError(t('titleRequired'))
      return
    }
    setTitleError(undefined)
    unsealed.current = true
    saveAfterRest({ values: next }, patch.body !== undefined ? BODY_REST_MS : AUTOSAVE_REST_MS)
  }, [saveAfterRest, t])

  const seal = useCallback((extra: Omit<Patch, 'values' | 'version'> = {}) => {
    flush()
    unsealed.current = false
    save({ ...extra, values: current.current, version: true })
  }, [flush, save])
  // Leaving the editor — Done, Back, another page — mints what this sitting wrote.
  const sealOnLeave = useRef(seal)
  sealOnLeave.current = seal
  useEffect(() => () => {
    if (unsealed.current) sealOnLeave.current()
  }, [])

  const publish = () => seal({
    then: (saved) => {
      if (!saved.latestVersion) return
      publishPage.mutate(
        { expectedVersionId: saved.latestVersion.id, pageId: saved.id },
        { onSuccess: onDone },
      )
    },
  })
  const canPublish = page.kind === 'document' && page.status !== 'published' && !page.publishedReadOnly
  const actions: PageHeaderAction[] = [
    ...(canPublish ? [{
      disabled: publishPage.isPending,
      id: 'publish-page',
      label: t('publish'),
      onSelect: publish,
      primary: true,
      priority: 100,
    } satisfies PageHeaderAction] : []),
    {
      id: 'page-editor-done',
      label: t('done'),
      onSelect: onDone,
      primary: !canPublish,
      priority: 90,
    },
    ...(page.kind !== 'folder' ? [{
      compact: true,
      icon: 'ellipsis',
      id: 'page-editor-more',
      items: [{ id: 'name-version', label: t('nameVersion'), onSelect: () => setNaming(true) }],
      kind: 'menu',
      label: t('moreDocumentActions'),
      priority: 10,
      title: t('moreDocumentActions'),
    } satisfies PageHeaderAction] : []),
  ]
  const location = pageLocation(spaceName, page, pages, values.title)

  return (
    <div className="h-full">
      <KnowledgePane
        shareDocument={page ?? undefined}
        bottomActions={actions}
        hideNavigation={hideNavigation}
        onBack={onBack}
        screen={screen}
        title={editorTitle ?? t('editDocument')}
        titleAside={(
          <div className="flex min-w-0 items-center gap-3">
            <nav aria-label={t('documentLocation')} className="truncate text-sm text-[color:var(--tx3)]" title={location}>
              {location}
            </nav>
            <SaveStatus
              className="shrink-0"
              error={conflict ? common('autosave.conflict') : null}
              onRetry={conflict ? undefined : retry}
              state={conflict ? 'failed' : state}
            />
            <PresenceStrip presence={presence} />
          </div>
        )}
      >
        <PageEditorForm
          bodyFormat={bodyFormat}
          bodyRef={setBody}
          formId={formId}
          labelsEditable={labelsEditable}
          locationEditable={false}
          onChange={change}
          onCommit={flush}
          overlay={(
            <DocumentPresenceMarks
              container={body}
              participants={presence.participants}
              registerScrollTo={presence.registerScrollTo}
            />
          )}
          page={page}
          pages={pages}
          showChangeComment={false}
          spaceName={spaceName}
          titleError={titleError}
          values={values}
        />
      </KnowledgePane>
      <VersionNameDialog
        onClose={() => setNaming(false)}
        onSubmit={(changeComment) => {
          seal({ changeComment })
          setNaming(false)
        }}
        open={naming}
        submitLabel={t('nameVersionSubmit')}
        testId="page-name-version-dialog"
        title={t('nameVersionTitle')}
      />
    </div>
  )
}
