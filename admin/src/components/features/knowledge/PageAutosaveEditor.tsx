import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  usePublishKnowledgePage,
  type KnowledgePageRecord,
} from '../../../facades/knowledge/hooks'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { PresenceStrip } from '../../shared/presence/PresenceStrip'
import { SaveStatus } from '../../shared/SaveStatus'
import { KnowledgePane } from './KnowledgePane'
import { PageEditorForm, pageLocation } from './PageEditorForm'
import { DocumentPresenceMarks } from './presence/DocumentPresenceMarks'
import { usePageAutosave } from './usePageAutosave'
import { VersionNameDialog } from './VersionNameDialog'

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
  // A refused publication toasts through the app-wide default, as the reader's Publish does.
  const publishPage = usePublishKnowledgePage()
  const [naming, setNaming] = useState(false)
  const { change, conflict, flush, presence, retry, seal, setBody, state, titleError, values, body } =
    usePageAutosave({ labelsEditable, page })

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
