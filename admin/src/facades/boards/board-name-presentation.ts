import { boardColumnDisplayName } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import type { BoardColumnRecord, BoardRecord } from './hooks'

// Built-in names live in the `projects` catalog. Naming the namespace here
// lets a screen pass its own translator (the trigger editor's is `triggers`)
// without showing the raw key.
const BOARD_NAMES = { ns: 'projects' } as const

export const projectBoardName = (board: Pick<BoardRecord, 'name' | 'systemNameKey'>, t: TFunction): string =>
  board.systemNameKey ? t(`boardNames.board.${board.systemNameKey}`, BOARD_NAMES) : board.name

export const projectBoardColumnName = (
  column: Pick<BoardColumnRecord, 'name' | 'systemNameKey'> & Partial<Pick<BoardColumnRecord, 'iconEmoji'>>,
  t: TFunction,
): string => {
  const name = column.systemNameKey ? t(`boardNames.column.${column.systemNameKey}`, BOARD_NAMES) : column.name
  return boardColumnDisplayName({ name, iconEmoji: column.iconEmoji })
}
