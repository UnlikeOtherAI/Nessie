import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'

import type { PageHeaderMenuItem } from '../../components/shared/ResponsivePageHeader'
import { isSourceSyncing, useProjectSources, useSourceAction } from '../../facades/board-sources/hooks'
import { SOURCE_HEALTH, sourceStatusDetail } from '../../facades/board-sources/health'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { projectSettingsPath } from '../../navigation/project-sections'
import { useToasts } from '../../providers/ToastProvider'

type BoardSourceMenuScope = {
  active: boolean
  boardId: string | undefined
  canAdminister: boolean
  projectId: string | undefined
}

/** Configure's source freshness, sync and repair doorways share the board's cache. */
export const useProjectBoardSourceMenu = ({
  active, boardId, canAdminister, projectId,
}: BoardSourceMenuScope): PageHeaderMenuItem[] => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const { data: boardSources = [] } = useProjectSources(active ? projectId : undefined, boardId)
  const sourceAction = useSourceAction(projectId ?? '')
  if (!projectId) return []

  // The sync block is the menu's first rows on a remote board: "is what I am
  // looking at current?" is the question a person answers immediately before
  // dragging a card, so the answer and its remedy stay one press from the
  // board (docs/standards/capability-health-alerts.md). The row's detail
  // carries the freshness sentence the retired status strip used to paint on
  // the board itself.
  return boardSources.flatMap((source): PageHeaderMenuItem[] => {
    const detail = sourceStatusDetail(source)
    // No press may promise an action the server would refuse: somebody who
    // cannot administer the project still reads the freshness, as a
    // footnote rather than a button.
    if (!canAdminister) {
      return [{ id: `source-${source.id}`, kind: 'note', label: detail }]
    }
    const remedy = SOURCE_HEALTH[source.healthState].remedy
    const syncing = isSourceSyncing(source) || sourceAction.isPending
    return [{
      detail,
      disabled: syncing,
      id: `source-${source.id}`,
      label: syncing
        ? t('boardView.syncing')
        : boardSources.length === 1 ? t('boardView.sync') : t('boardView.syncNamed', { name: source.name }),
      onSelect: () => {
        // A source whose health names a remedy cannot be fixed by syncing:
        // the row is the doorway to the remedy instead.
        if (remedy) {
          void navigate(`${projectSettingsPath(source.projectId, 'sources')}&source=${source.id}`)
          return
        }
        sourceAction.mutate(
          { id: source.id, action: 'sync', sourceProjectId: source.projectId },
          {
            // A press that changed nothing has to say so: the freshness line
            // reads the same either way, so silence here is indistinguishable
            // from a sync that has not started.
            onError: (cause) =>
              pushToast({
                body: formErrorMessage(cause, t('boardView.syncStartFailed')),
                title: t('boardView.syncFailedNamed', { name: source.name }),
              }),
          },
        )
      },
    }]
  })

}
