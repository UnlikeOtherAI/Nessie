import { useTranslation } from 'react-i18next'
import { Notice } from '../../../primitives/Notice'
import { QueryState, type QueryStateProps } from '../../../shared/QueryState'
import type { useKnowledge } from '../KnowledgeProvider'

/** Cached navigation can draw rows while the live read resolves their actions. */
export const finderKnowledgeReadState = (knowledge: ReturnType<typeof useKnowledge>, orgScope: boolean) => {
  const scopedReadUnresolved = !orgScope && !knowledge.selectedSpace && !knowledge.spacesLoaded
  return {
    scopedReadUnresolved,
    pagesQuery: {
      isError: knowledge.pagesLoadFailed || knowledge.spacesLoadFailed,
      isLoading: knowledge.pagesLoading || (scopedReadUnresolved && !knowledge.spacesLoadFailed),
      refetch: () => {
        if (knowledge.spacesLoadFailed) knowledge.refetchSpaces()
        if (knowledge.pagesLoadFailed) knowledge.refetchPages()
      },
    },
    spaceQuery: { isLoading: true, isError: false, refetch: knowledge.refetchSpaces },
  }
}

export const FinderScopeReadState = ({
  query, unavailable = false,
}: {
  query: QueryStateProps['query']
  unavailable?: boolean
}) => {
  const { t } = useTranslation('knowledgeFinder')
  return <div className="min-w-0 flex-1">
    {unavailable ? (
      <Notice tone="neutral" className="m-4" role="alert">{t('folderUnavailable')}</Notice>
    ) : (
      <QueryState
        className="py-6"
        errorLabel={t('couldNotLoadTheseDocuments')}
        loadingLabel={t('loadingDocuments')}
        query={query}
      >
        {() => null}
      </QueryState>
    )}
  </div>
}
