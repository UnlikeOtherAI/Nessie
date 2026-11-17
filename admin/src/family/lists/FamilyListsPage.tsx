import { useEffect, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useAgentRealtime } from '../../facades/agents/realtime'
import { useCreateBoard } from '../../facades/boards/hooks'
import { familyViewer } from '../../navigation/family-sections'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useRedirect } from '../../navigation/redirect'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyEmptyState } from '../shell'
import { ListCards } from './ListCards'
import { ListNameDialog } from './ListNameDialog'
import { ListView } from './ListView'
import { useFamilyLists } from './useFamilyLists'
import './family-lists.css'

export const FAMILY_LISTS_ROOT = '/family/lists'
export const familyListPath = (boardId: string): string => `${FAMILY_LISTS_ROOT}/${encodeURIComponent(boardId)}`

/**
 * Lists. Wider than a phone, every list on the left and the open one beside
 * them, Shopping open when the address names none. On a phone the lists and
 * a list are two screens; which is on screen is always the address
 * (`/family/lists`, `/family/lists/:boardId`), never component state.
 */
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
  // The work board's own liveness: the tab's activity socket refreshes the
  // board and ticket reads on `task.updated` and `board.updated`. The family
  // frame mounts no work shell, so this screen joins the socket itself.
  useAgentRealtime({})

  const active = boardId ? family.lists.find((list) => list.board.id === boardId) ?? null : null
  const firstId = family.lists[0]?.board.id

  useEffect(() => {
    if (!phoneLayout && pathname === FAMILY_LISTS_ROOT && firstId) redirect(familyListPath(firstId))
  }, [firstId, pathname, phoneLayout, redirect])

  const listsColumn = family.projectId ? (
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
  ) : null

  const opened = active && family.projectId ? (
    <ListView key={active.board.id} list={active} onRemoved={() => void openRoute(FAMILY_LISTS_ROOT, { replace: true })}
      panel={!phoneLayout} parent={parent} projectId={family.projectId} />
  ) : (
    <div className="flist-missing">
      <FamilyEmptyState
        action={boardId ? <FamilyButton onClick={() => void openRoute(FAMILY_LISTS_ROOT)} tone="quiet">{t('backToLists')}</FamilyButton> : undefined}
        body={boardId ? t('missing') : t('pick')}
      />
    </div>
  )

  const query = { isError: family.isError, isLoading: family.isPending, refetch: family.refetch }
  return (
    <QueryState errorLabel={t('error')} loadingLabel={t('loading')} loadingVariant="list" query={query}>
      {() => !family.projectId ? (
        <div className="family-page"><ScreenHeader title={t('title')} />
          <div className="family-page-body"><FamilyEmptyState body={t('noFamilyProject')} /></div>
        </div>
      ) : (
        <>
          {phoneLayout ? (
            <div className="flist-page" data-layout="single">{boardId ? opened : listsColumn}</div>
          ) : (
            <div className="flist-page" data-layout="split">
              <div className="flist-lists-column">{listsColumn}</div>
              <div className="flist-open-column">{opened}</div>
            </div>
          )}
          {creating ? (
            <ListNameDialog
              mode="new"
              onClose={() => setCreating(false)}
              onSave={async (name) => {
                // Copying To do's two columns makes a list, not a work board.
                const toDo = family.toDo?.boardId
                const board = await createBoard.mutateAsync({ name, ...(toDo ? { copyColumnsFromBoardId: toDo } : {}) })
                setCreating(false)
                void openRoute(familyListPath(board.id))
              }}
            />
          ) : null}
        </>
      )}
    </QueryState>
  )
}
