import { useTranslation } from 'react-i18next'

import { useProjectSource } from '../../../facades/board-sources/hooks'

/** Resolve the source's current name; trigger config stores only stable IDs. */
export const BoardIssueSourceFact = ({ projectId, sourceId }: { projectId: string; sourceId: string }) => {
  const { t } = useTranslation('triggers')
  const source = useProjectSource(projectId, sourceId)
  return <>{source.data?.id === sourceId ? source.data.name : t('fields.issueSource')}</>
}
