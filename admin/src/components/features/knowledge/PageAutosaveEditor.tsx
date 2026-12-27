import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  usePublishKnowledgePage,
  type KnowledgePageRecord,
} from '../../../facades/knowledge/hooks'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { PresenceStrip } from '../../shared/presence/PresenceStrip'
import { SaveStatus } from '../../shared/SaveStatus'
import { PageEditorChrome } from './PageEditorChrome'
import { DOCUMENT_COMMENT_LIMIT } from './PageEditorForm'
import { DocumentPresenceMarks } from './presence/DocumentPresenceMarks'
import { usePageAutosave } from './usePageAutosave'
import { VersionNameDialog } from './VersionNameDialog'

/**
 * An open document saves as it is typed
 * (docs/standards/design-system.md → "Settings save as they change"). Each
 * save sends the whole page with the revision last read as `If-Match`; the
 * server advances the active draft until it is published. When somebody else
 * saves first, the editor reloads and explains the conflict in its save status.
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
  const {
    body, change, conflict, finish, flush, isCurrent, presence, reloading, retry, seal, sealing,
    setBody, state, titleError, values,
  } = usePageAutosave({ labelsEditable, page })

  const publish = () => seal({
    then: (saved) => {
      if (!saved.latestVersion) return
      publishPage.mutate(
        { expectedVersionId: saved.latestVersion.id, pageId: saved.id, revision: saved.revision },
        { onSuccess: () => { if (isCurrent(values)) onDone() } },
      )
    },
  })
  const canPublish = page.kind === 'document' && page.status !== 'published' && !page.publishedReadOnly
  const invalidTitle = Boolean(titleError)
  const busy = invalidTitle || sealing || reloading || publishPage.isPending
  const actions: PageHeaderAction[] = [
    ...(canPublish ? [{
      disabled: busy,
      id: 'publish-page',
      label: t('publish'),
      onSelect: publish,
      primary: true,
      priority: 100,
    } satisfies PageHeaderAction] : []),
    {
      disabled: busy,
      id: 'page-editor-done',
      label: t('done'),
      onSelect: () => finish(onDone),
      primary: !canPublish,
      priority: 90,
    },
    ...(page.kind !== 'folder' ? [{
      compact: true,
      icon: 'ellipsis',
      id: 'page-editor-more',
      items: [{ disabled: busy, id: 'name-version', label: t('nameVersion'), onSelect: () => setNaming(true) }],
      kind: 'menu',
      label: t('moreDocumentActions'),
      priority: 10,
      title: t('moreDocumentActions'),
    } satisfies PageHeaderAction] : []),
  ]
  return (
    <div className="h-full">
      <PageEditorChrome
        actions={actions}
        asideExtra={(
          <>
            <SaveStatus
              className="shrink-0"
              error={conflict ? common('autosave.conflict') : null}
              onRetry={conflict ? undefined : retry}
              state={conflict ? 'failed' : invalidTitle && state === 'saved' ? 'idle' : state}
            />
            <PresenceStrip presence={presence} />
          </>
        )}
        bodyFormat={bodyFormat}
        bodyRef={setBody}
        formId={formId}
        hideNavigation={hideNavigation}
        labelsEditable={labelsEditable}
        locationEditable={false}
        onBack={onBack}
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
        screen={screen}
        showChangeComment={false}
        showLocation
        spaceName={spaceName}
        title={editorTitle ?? t('editDocument')}
        titleError={titleError}
        values={values}
      />
      {naming ? <VersionNameDialog
        maxLength={DOCUMENT_COMMENT_LIMIT}
        onClose={() => setNaming(false)}
        onSubmit={(changeComment) => {
          seal({ changeComment })
          setNaming(false)
        }}
        open
        submitLabel={t('nameVersionSubmit')}
        testId="page-name-version-dialog"
        title={t('nameVersionTitle')}
      /> : null}
    </div>
  )
}
