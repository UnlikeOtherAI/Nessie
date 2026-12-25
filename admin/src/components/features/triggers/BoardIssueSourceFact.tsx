import { useTranslation } from 'react-i18next'

import { useProjectSource } from '../../../facades/board-sources/hooks'

/** Resolve the source's current name; trigger config stores only stable IDs. */
export function useBoardIssueSourceName(projectId?: string, sourceId?: string) {
  const { t } = useTranslation('triggers')
  const source = useProjectSource(projectId, sourceId)
  return source.data && source.data.id === sourceId ? source.data.name : t('fields.issueSource')
}

export const BoardIssueSourceFact = ({ projectId, sourceId }: { projectId: string; sourceId: string }) =>
  <>{useBoardIssueSourceName(projectId, sourceId)}</>
