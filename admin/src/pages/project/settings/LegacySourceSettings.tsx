import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useProjectSource } from '../../../facades/board-sources/hooks'
import { useRedirect } from '../../../navigation/redirect'
import { QueryState } from '../../../components/shared/QueryState'
import { useTranslation } from 'react-i18next'

/** Existing health notifications carry a source id rather than a board id. */
export const LegacySourceSettings = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('projects')
  const [params] = useSearchParams()
  const sourceId = params.get('source') ?? undefined
  const query = useProjectSource(projectId, sourceId)
  const redirect = useRedirect()
  useEffect(() => {
    if (sourceId && !query.isSuccess) return
    const source = query.data
    redirect(source?.boardId
      ? `/projects/${projectId}/boards/${source.boardId}/settings?tab=sources&source=${source.id}`
      : `/projects/${projectId}/settings?section=boards`)
  }, [projectId, query.data, query.isSuccess, redirect, sourceId])
  return sourceId ? <QueryState query={query} loadingLabel={t('sourceSettings.loading')}
    errorLabel={t('boardSettings.sourcesError')}>{() => null}</QueryState> : null
}
