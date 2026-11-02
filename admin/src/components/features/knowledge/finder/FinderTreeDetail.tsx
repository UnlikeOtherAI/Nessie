import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../shared/EmptyState'

type FinderTreeDetailProps = {
  documentPane?: ReactNode
  virtualContent?: ReactNode
  folderContent?: ReactNode
  empty?: boolean
}

/** Content beside the hierarchy; changing it must never switch the active view. */
export const FinderTreeDetail = ({
  documentPane,
  virtualContent,
  folderContent,
  empty = false,
}: FinderTreeDetailProps) => {
  const { t } = useTranslation('knowledgeFinder')
  if (documentPane) return documentPane
  if (virtualContent) return virtualContent
  if (folderContent) return folderContent
  return (
    <div className="flex h-full items-start justify-center p-6">
      <EmptyState className="max-w-lg">
        {t(empty ? 'empty' : 'selectDocumentHint')}
      </EmptyState>
    </div>
  )
}
