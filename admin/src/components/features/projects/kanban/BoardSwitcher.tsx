import type { BoardRecord } from '../../../../facades/boards/hooks'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../../primitives/TabBar'
import { projectBoardName } from '../../../../facades/boards/board-name-presentation'

type BoardSwitcherProps = {
  boards: BoardRecord[]
  activeBoardId: string
  onSelect: (boardId: string) => void
}

/**
 * Which board of this project is on screen — on the single-column layout only.
 *
 * On every wider layout the Projects sidebar is pinned beside the board and
 * already draws each board as a row, so a strip here would be a second doorway
 * to one choice and the reader would have to guess which one moved them. The
 * single-column layout has no pinned sidebar and the board screen's leading
 * doorway is Back, so without this strip a phone could not reach a project's
 * second board at all (AGENTS.md → "Rule zero").
 *
 * The shared `TabBar` — boards are tabs of one screen, not routes of their
 * own, so the choice rides in `?board=` written with `replace` and Back leaves
 * the project rather than walking the boards somebody looked at. A project
 * with one board shows no strip: a single-choice selector names no decision.
 */
export const BoardSwitcher = ({ boards, activeBoardId, onSelect }: BoardSwitcherProps) => {
  const { t } = useTranslation('projects')
  if (boards.length < 2) return null
  return (
    <TabBar
      ariaLabel={t('boardView.switcherLabel')}
      idPrefix="project-board"
      items={boards.map((board) => ({
        // The strip takes a plain string, so a board's emoji rides in front of
        // its name — the same glyph the sidebar row shows, in the one place a
        // board is chosen without the sidebar.
        label: board.iconEmoji ? `${board.iconEmoji} ${projectBoardName(board, t)}` : projectBoardName(board, t),
        testId: `board-tab-${board.id}`,
        value: board.id,
      }))}
      onChange={onSelect}
      role="tablist"
      size="sm"
      value={activeBoardId}
    />
  )
}
