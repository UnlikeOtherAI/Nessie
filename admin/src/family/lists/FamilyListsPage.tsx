import { useEffect, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useAgentRealtime } from '../../facades/agents/realtime'
import { useCreateBoard } from '../../facades/boards/hooks'
import { familyViewer } from '../../navigation/family-sections'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useRedirect } from '../../navigation/redirect'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyEmptyState, FamilySplitLayout } from '../shell'
import { ListCards } from './ListCards'
import { ListNameDialog } from './ListNameDialog'
import { ListView } from './ListView'
import { useFamilyLists } from './useFamilyLists'
import './family-lists.css'

export const FAMILY_LISTS_ROOT = '/family/lists'
export const familyListPath = (boardId: string): string => `${FAMILY_LISTS_ROOT}/${encodeURIComponent(boardId)}`

export const FamilyListsPage = () => {
  const { t } = useTranslation('family-lists')
  const { me } = useAuthSession()
  const family = useFamilyLists()
  const { boardId } = useParams()
  const { pathname } = useLocation()
  const phoneLayout = usePhoneLayout()
  const openRoute = useOpenRoute()
  const redirect = useRedirect()
  const createBoard = useCreateBoard(family.projectId ?? '')
  const [creating, setCreating] = useState(false)
  const parent = familyViewer(me).parent
  useAgentRealtime({})

  const active = boardId ? family.lists.find((list) => list.board.id === boardId) ?? null : null
  const firstId = family.lists[0]?.board.id

  useEffect(() => {
    if (!phoneLayout && pathname === FAMILY_LISTS_ROOT && firstId) redirect(familyListPath(firstId))
  }, [firstId, pathname, phoneLayout, redirect])

  const query = { isError: family.isError, isLoading: family.isPending, refetch: family.refetch }
  if (!family.isPending && !family.isError && !family.projectId) {
    return (
      <div className="family-page"><ScreenHeader title={t('title')} />
        <div className="family-page-body"><FamilyEmptyState body={t('noFamilyProject')} /></div>
      </div>
    )
  }

  return (
    <>
      <FamilySplitLayout
        className="flist-page"
        detail={active && family.projectId ? (
          <ListView key={active.board.id} list={active}
            onRemoved={() => void openRoute(FAMILY_LISTS_ROOT, { replace: true })}
            panel={!phoneLayout} parent={parent} projectId={family.projectId} />
        ) : null}
        detailSurface="paper"
        errorLabel={t('error')}
        hasSelection={Boolean(boardId)}
        list={family.projectId ? (
          <div className="family-page flist-lists">
            <ScreenHeader
              actions={[{
                collapse: 'never', icon: 'plus', id: 'family-new-list', label: t('newList'),
                onSelect: () => setCreating(true), primary: true, priority: 0,
              }]}
              title={t('title')}
            />
            <div className="family-page-body">
              <ListCards activeBoardId={active?.board.id ?? null} lists={family.lists}
                onOpen={(list) => void openRoute(familyListPath(list.board.id))} projectId={family.projectId} />
            </div>
          </div>
        ) : null}
        loadingLabel={t('loading')}
        missingActionLabel={t('backToLists')}
        missingBody={t('missing')}
        onMissingBack={() => void openRoute(FAMILY_LISTS_ROOT)}
        phoneLayout={phoneLayout}
        pickBody={t('pick')}
        query={query}
      />
      {creating ? (
        <ListNameDialog
          mode="new"
          onClose={() => setCreating(false)}
          onSave={async (name) => {
            const toDo = family.toDo?.boardId
            const board = await createBoard.mutateAsync({ name, ...(toDo ? { copyColumnsFromBoardId: toDo } : {}) })
            setCreating(false)
            void openRoute(familyListPath(board.id))
          }}
        />
      ) : null}
    </>
  )
}
