import { useTranslation } from 'react-i18next'
import { FamRow, FamRowIcon } from '@nessie/family-ui'

import { Icon, type IconName } from '../../components/primitives/icons'
import { useBoardTasks } from '../../facades/boards/hooks'
import { itemsLeft, type FamilyList } from './list-model'

const ICONS: Record<FamilyList['kind'], IconName> = { shopping: 'shoppingBasket', toDo: 'check', other: 'list' }

/** How many are left, read through the list's own board read (shared with the open list). */
const LeftCount = ({ list, projectId }: { list: FamilyList; projectId: string }) => {
  const { t } = useTranslation('family-lists')
  const read = useBoardTasks(projectId, list.board.id)
  if (!read.data) return ' '
  const left = itemsLeft(read.data.tasks, list.board)
  return left === 0 ? t('count.none') : t('count.left', { count: left })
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
    <ul aria-label={t('allLists')} className="fam-list">
      {lists.map((list) => (
        <li key={list.board.id}>
          <FamRow
            current={list.board.id === activeBoardId}
            data-kind={list.kind}
            end={<Icon name="chevronRight" />}
            line={<LeftCount list={list} projectId={projectId} />}
            onOpen={() => onOpen(list)}
            picture={<FamRowIcon><Icon name={ICONS[list.kind]} /></FamRowIcon>}
            title={list.board.name}
          />
        </li>
      ))}
    </ul>
  )
}
