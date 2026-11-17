import { faBasketShopping, faCheck, faListUl } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'

import { useBoardTasks } from '../../facades/boards/hooks'
import { itemsLeft, type FamilyList } from './list-model'

const ICONS = { shopping: faBasketShopping, toDo: faCheck, other: faListUl } as const

/** How many are left, read through the list's own board read (shared with the open list). */
const LeftCount = ({ list, projectId }: { list: FamilyList; projectId: string }) => {
  const { t } = useTranslation('family-lists')
  const read = useBoardTasks(projectId, list.board.id)
  if (!read.data) return <span className="flist-card-count">{' '}</span>
  const left = itemsLeft(read.data.tasks, list.board)
  return <span className="flist-card-count">{left === 0 ? t('count.none') : t('count.left', { count: left })}</span>
}

/**
 * Every list as a card, Shopping and To do first, with how many items are
 * left. Wider than a phone it is the column beside the open list.
 */
export const ListCards = ({ activeBoardId, lists, onOpen, projectId }: {
  activeBoardId: string | null
  lists: readonly FamilyList[]
  onOpen: (list: FamilyList) => void
  projectId: string
}) => {
  const { t } = useTranslation('family-lists')
  return (
    <ul aria-label={t('allLists')} className="flist-cards">
      {lists.map((list) => (
        <li key={list.board.id}>
          <button
            aria-current={list.board.id === activeBoardId ? 'page' : undefined}
            className="flist-card"
            data-kind={list.kind}
            onClick={() => onOpen(list)}
            type="button"
          >
            <span aria-hidden className="flist-card-icon"><FontAwesomeIcon icon={ICONS[list.kind]} /></span>
            <span className="flist-card-text">
              <b>{list.board.name}</b>
              <LeftCount list={list} projectId={projectId} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
