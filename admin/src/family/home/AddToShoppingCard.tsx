import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AddItemField } from '../lists/AddItemField'
import type { FamilyList } from '../lists/list-model'
import { useFamilyLists } from '../lists/useFamilyLists'
import { useListItems } from '../lists/useListItems'
import { HomeCard, HomeCardLink } from './HomeCard'
import '../lists/family-lists.css'

const AddField = ({ list, projectId }: { list: FamilyList; projectId: string }) => {
  const { t } = useTranslation('family-home')
  const items = useListItems(projectId, list)
  const [added, setAdded] = useState<string | null>(null)
  return (
    <HomeCard
      action={<HomeCardLink label={t('lists.open')} testId="fhome-add-shopping-open"
        to={`/family/lists/${encodeURIComponent(list.board.id)}`} />}
      className="fhome-list"
      testId="fhome-add-shopping"
      title={t('lists.shopping')}
    >
      <AddItemField onAdd={(title) => { setAdded(title); items.add(title) }} placeholder={t('lists.addChild')} />
      {items.refusal?.kind === 'add' ? (
        <p className="flist-line" data-tone="refused" role="alert">
          {t('lists.refused.add', { title: items.refusal.title })}
        </p>
      ) : added ? <p className="flist-line" role="status">{t('lists.added', { title: added })}</p> : null}
    </HomeCard>
  )
}

/**
 * A child's way to say what the family is out of: one field that adds to the
 * Shopping list, and a line saying it went on. The list itself is one press
 * away in Lists.
 */
export const AddToShoppingCard = () => {
  const lists = useFamilyLists()
  const list = lists.lists.find((candidate) => candidate.kind === 'shopping')
  if (!list || !lists.projectId) return null
  return <AddField list={list} projectId={lists.projectId} />
}
