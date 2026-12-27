import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnowledgeVersions, type KnowledgeVersionRecord } from '../../../facades/knowledge/hooks'
import { QueryState } from '../../shared/QueryState'

/** Only a successful read can tell a document or workbook that its history is empty. */
export const KnowledgeVersions = ({ children, pageId }: {
  children: (versions: KnowledgeVersionRecord[]) => ReactNode
  pageId: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const versions = useKnowledgeVersions(pageId)
  return (
    <QueryState
      errorLabel={t('versionHistoryFailed')}
      loadingLabel={common('loading')}
      query={{ isError: versions.isError, isLoading: versions.isPending, refetch: versions.refetch }}
    >
      {() => children(versions.data ?? [])}
    </QueryState>
  )
}
