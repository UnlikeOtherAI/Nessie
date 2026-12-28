import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { KnowledgePane } from './KnowledgePane'
import { PageEditorForm, pageLocation, type PageFormValues } from './PageEditorForm'

export type PageEditorChromeProps = {
  actions: PageHeaderAction[]
  asideExtra?: ReactNode
  bodyFormat?: 'markdown'
  bodyRef?: (element: HTMLDivElement | null) => void
  formError?: string
  recoveredText?: { label: string; body: string }
  formId: string
  hideNavigation?: boolean
  labelsEditable: boolean
  locationEditable: boolean
  onBack?: () => void
  onChange: (patch: Partial<PageFormValues>) => void
  onCommit?: () => void
  overlay?: ReactNode
  page?: KnowledgePageRecord | null
  pages: KnowledgePageRecord[]
  reloading?: boolean
  screen?: boolean
  showChangeComment: boolean
  showLocation: boolean
  spaceName: string
  title: string
  titleError?: string
  values: PageFormValues
}

/**
 * Shared pane + breadcrumb location + {@link PageEditorForm} chrome used by
 * both submitting (`PageEditor`) and autosaving (`PageAutosaveEditor`) editors.
 */
export const PageEditorChrome = ({
  actions,
  asideExtra,
  bodyFormat,
  bodyRef,
  formError,
  recoveredText,
  formId,
  hideNavigation = false,
  labelsEditable,
  locationEditable,
  onBack,
  onChange,
  onCommit,
  overlay,
  page,
  pages,
  reloading,
  screen = false,
  showChangeComment,
  showLocation,
  spaceName,
  title,
  titleError,
  values,
}: PageEditorChromeProps) => {
  const { t } = useTranslation('knowledgeContent')
  const location = pageLocation(spaceName, page, pages, values.title)
  const locationNav = (
    <nav aria-label={t('documentLocation')} className="truncate text-sm text-[color:var(--tx3)]" title={location}>
      {location}
    </nav>
  )

  return (
    <KnowledgePane
      bottomActions={actions}
      hideNavigation={hideNavigation}
      onBack={onBack}
      screen={screen}
      shareDocument={page ?? undefined}
      title={title}
      titleAside={
        asideExtra ? (
          <div className="flex min-w-0 items-center gap-3">
            {locationNav}
            {asideExtra}
          </div>
        ) : showLocation ? (
          locationNav
        ) : undefined
      }
    >
      <PageEditorForm
        bodyFormat={bodyFormat}
        bodyRef={bodyRef}
        formError={formError}
        recoveredText={recoveredText}
        formId={formId}
        labelsEditable={labelsEditable}
        locationEditable={locationEditable}
        onChange={onChange}
        onCommit={onCommit}
        overlay={overlay}
        page={page}
        pages={pages}
        reloading={reloading}
        showChangeComment={showChangeComment}
        spaceName={spaceName}
        titleError={titleError}
        values={values}
      />
    </KnowledgePane>
  )
}
