import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { EpicProgress, BoardEpicDisplayRecord } from '@nessie/schemas'

import { Icon } from '../../../primitives/icons'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'

/**
 * A board's epics as its cards and rows draw them
 * (docs/standards/ticket-types-and-epics.md → "Cards and lines"): the board
 * read's `epics`, by id, so a child's card can name its epic — even one the
 * read itself left out — and an epic's card its progress. Outside a board
 * (a ticket card in chat) there are none, and nothing is drawn.
 */
const BoardEpicsContext = createContext<ReadonlyMap<string, BoardEpicDisplayRecord>>(new Map())

export const BoardEpicsProvider = ({ children, epics }: {
  children: ReactNode; epics: readonly BoardEpicDisplayRecord[]
}) => {
  const byId = useMemo(() => new Map(epics.map((epic) => [epic.id as string, epic])), [epics])
  return <BoardEpicsContext.Provider value={byId}>{children}</BoardEpicsContext.Provider>
}

export const useBoardEpics = () => useContext(BoardEpicsContext)

/** The board read's summary of this epic, or null. */
export const useBoardEpic = (epicId: string | null | undefined): BoardEpicDisplayRecord | null => {
  const epics = useContext(BoardEpicsContext)
  return epicId ? epics.get(epicId) ?? null : null
}

/** What an epic is called on a row that names it. */
export const useEpicTitle = () => {
  const { t } = useTranslation('projects')
  const { t: commonT } = useTranslation('common')
  return (epic: Pick<BoardEpicDisplayRecord, 'title'>): string =>
    epic.title === undefined ? commonT('loading') : epic.title ?? t('task.untitled')
}

/**
 * The epic a child's card sits in: its mark and title, truncated. Display
 * only — a control inside the card's own button would nest one interactive
 * element in another; the epic is one tap away in the child's dialog.
 */
export const EpicChip = ({ epic }: { epic: BoardEpicDisplayRecord }) => {
  const { t } = useTranslation('projects')
  const title = useEpicTitle()(epic)
  return (
    <span
      aria-label={t('boardList.inEpic', { title })}
      className="admin-epic-chip"
      data-epic-chip={epic.id}
      role="img"
      title={t('boardList.inEpic', { title })}
    >
      <TaskTypeMark type={epic.type} />
      <span aria-hidden className="min-w-0 truncate">{title}</span>
    </span>
  )
}

/** How far along an epic is: a check, *3/7*, and in words for a screen reader. */
export const EpicProgressCount = ({ progress }: { progress: EpicProgress }) => {
  const { t } = useTranslation('projects')
  const label = t('boardList.progressNamed', { count: progress.total, done: progress.done })
  return (
    <span
      aria-label={label}
      className="flex shrink-0 items-center gap-1 text-[10px] font-semibold text-[color:var(--tx3)]"
      data-epic-progress
      role="img"
      title={label}
    >
      <Icon name="checklist" size="xs" />
      {progress.done}/{progress.total}
    </span>
  )
}
