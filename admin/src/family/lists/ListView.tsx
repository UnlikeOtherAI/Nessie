import { useMemo, useState } from 'react'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../../components/shared/page-header-action-types'
import { useRemoveBoard, useUpdateBoard } from '../../facades/boards/hooks'
import { useArchiveDoneTasks } from '../../facades/tasks/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyCard } from '../shell'
import { AddItemField } from './AddItemField'
import { ItemRow, type DayFormats } from './ItemRow'
import { ItemSheet } from './ItemSheet'
import { canRemoveList, type FamilyList, type ListItem } from './list-model'
import { ListNameDialog } from './ListNameDialog'
import { useFamilyPeople } from './useFamilyPeople'
import { useListItems } from './useListItems'
import { usePhotoToList } from './usePhotoToList'

type Dialogs = 'rename' | 'remove' | 'clear' | null

/**
 * One list: the add field, the open items, and the ticked ones folded away
 * under them ("Got" on Shopping, "Done" elsewhere) with Clear ticked. A parent
 * may rename the list, and remove any list but Shopping and To do.
 */
export const ListView = ({ list, onRemoved, panel, parent, projectId }: {
  list: FamilyList
  onRemoved: () => void
  /** Drawn beside the lists rather than as the screen of its own. */
  panel: boolean
  parent: boolean
  projectId: string
}) => {
  const { t, i18n } = useTranslation('family-lists')
  const { token } = useAuthSession()
  const items = useListItems(projectId, list)
  const people = useFamilyPeople()
  const photo = usePhotoToList(list)
  const updateBoard = useUpdateBoard(projectId)
  const removeBoard = useRemoveBoard(projectId)
  const archiveTicked = useArchiveDoneTasks()
  const [openItemId, setOpenItemId] = useState<string | null>(null)
  const [showTicked, setShowTicked] = useState(false)
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [listError, setListError] = useState<string | null>(null)
  const now = new Date()
  const formats = useMemo<DayFormats>(() => ({
    date: new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' }),
    time: new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }),
  }), [i18n.language])
  const kind = list.kind
  const openItem = [...items.open, ...items.ticked].find((item) => item.task.id === openItemId)?.task

  const actions: PageHeaderAction[] = parent ? [{
    id: 'family-list-manage',
    icon: 'ellipsis',
    items: [
      { icon: 'pencil', id: 'family-list-rename', label: t('manage.rename'), onSelect: () => setDialog('rename') },
      ...(canRemoveList(list, parent)
        ? [{ icon: 'trash' as const, id: 'family-list-remove', label: t('manage.remove'), onSelect: () => setDialog('remove') }]
        : []),
    ],
    kind: 'menu',
    label: t('manage.label'),
    priority: 10,
  }] : []

  const row = (item: ListItem) => (
    <ItemRow
      formats={formats}
      item={item}
      key={item.task.id}
      now={now}
      onOpen={() => setOpenItemId(item.task.id)}
      onToggle={() => items.toggle(item)}
      person={item.task.assigneeUserId ? people.byId.get(item.task.assigneeUserId) : undefined}
      token={token}
    />
  )

  const refusal = items.refusal
  const leftLine = items.isPending ? undefined
    : items.open.length === 0 ? t('count.none') : t('count.left', { count: items.open.length })

  return (
    <div className="family-page flist-list" data-kind={kind} data-panel={panel ? '' : undefined}>
      <ScreenHeader actions={actions} role={panel ? 'panel' : 'screen'} subtitle={leftLine} title={list.board.name} />
      <div className="family-page-body">
        <AddItemField
          onAdd={items.add}
          photo={kind === 'shopping' ? { onPick: (file) => void photo.sendPhoto(file), ready: photo.ready, state: photo.state } : undefined}
          placeholder={t(kind === 'shopping' ? 'add.placeholderShopping' : kind === 'toDo' ? 'add.placeholderToDo' : 'add.placeholder')}
        />
        {refusal ? (
          <p className="flist-line" data-tone="refused" role="alert">{t(`refused.${refusal.kind}`, { title: refusal.title })}</p>
        ) : null}
        {listError ? <p className="flist-line" data-tone="refused" role="alert">{listError}</p> : null}

        {items.isError && items.isPending ? (
          <FamilyCard>
            <p className="flist-quiet">{t('itemsError')}</p>
            <FamilyButton onClick={() => void items.refetch()} tone="quiet">{t('tryAgain')}</FamilyButton>
          </FamilyCard>
        ) : items.isPending ? (
          <FamilyCard><p className="flist-quiet">{t('itemsLoading')}</p></FamilyCard>
        ) : (
          <FamilyCard className="flist-items-card">
            {items.open.length > 0
              ? <ul aria-label={t('openLabel', { list: list.board.name })} className="flist-items">{items.open.map(row)}</ul>
              : <p className="flist-quiet flist-empty-line">{t(items.ticked.length > 0 ? 'empty.allTicked' : `empty.${kind}`)}</p>}
          </FamilyCard>
        )}

        {items.ticked.length > 0 ? (
          <section className="flist-ticked" data-open={showTicked ? '' : undefined}>
            <div className="flist-ticked-head">
              <button aria-expanded={showTicked} className="flist-ticked-toggle" onClick={() => setShowTicked((open) => !open)} type="button">
                <FontAwesomeIcon className="flist-ticked-chevron" icon={faChevronDown} />
                {t(kind === 'shopping' ? 'ticked.got' : 'ticked.done', { n: items.ticked.length })}
              </button>
              <FamilyButton className="flist-clear" onClick={() => setDialog('clear')} tone="quiet">{t('ticked.clear')}</FamilyButton>
            </div>
            {showTicked ? <ul aria-label={t('tickedLabel')} className="flist-items">{items.ticked.map(row)}</ul> : null}
          </section>
        ) : null}
      </div>

      {openItem ? <ItemSheet item={openItem} onClose={() => setOpenItemId(null)} people={people.people} /> : null}
      {dialog === 'rename' ? (
        <ListNameDialog
          initialName={list.board.name}
          mode="rename"
          onClose={() => setDialog(null)}
          onSave={async (name) => {
            await updateBoard.mutateAsync({ id: list.board.id, name })
            setDialog(null)
          }}
        />
      ) : null}
      <ConfirmDialog
        body={<p>{t('remove.body', { list: list.board.name })}</p>}
        cancelLabel={t('remove.cancel')}
        confirmLabel={t('remove.confirm')}
        destructive
        onCancel={() => setDialog(null)}
        onConfirm={() => {
          removeBoard.mutate({ id: list.board.id, action: 'delete', confirmed: true }, {
            onError: () => {
              setDialog(null)
              setListError(t('remove.failed', { list: list.board.name }))
            },
            onSuccess: () => {
              setDialog(null)
              onRemoved()
            },
          })
        }}
        open={dialog === 'remove'}
        pending={removeBoard.isPending}
        stackActionsOnPhone
        title={t('remove.title', { list: list.board.name })}
      />
      <ConfirmDialog
        body={<p>{t(kind === 'shopping' ? 'clear.bodyGot' : 'clear.bodyDone', { count: items.ticked.length })}</p>}
        cancelLabel={t('clear.cancel')}
        confirmLabel={t('clear.confirm')}
        onCancel={() => setDialog(null)}
        onConfirm={() => {
          archiveTicked.mutate({ projectId, boardId: list.board.id, olderThanDays: null }, {
            onError: () => {
              setDialog(null)
              setListError(t('clear.failed'))
            },
            onSuccess: () => {
              setDialog(null)
              setShowTicked(false)
            },
          })
        }}
        open={dialog === 'clear'}
        pending={archiveTicked.isPending}
        stackActionsOnPhone
        title={t('clear.title')}
      />
    </div>
  )
}
