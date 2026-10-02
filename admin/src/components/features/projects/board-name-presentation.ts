import { boardColumnDisplayName } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import type { BoardColumnRecord, BoardRecord } from '../../../facades/boards/hooks'

export const projectBoardName = (board: Pick<BoardRecord, 'name' | 'systemNameKey'>, t: TFunction<'projects'>): string =>
  board.systemNameKey ? t(`boardNames.board.${board.systemNameKey}`) : board.name

export const projectBoardColumnName = (
  column: Pick<BoardColumnRecord, 'name' | 'systemNameKey'> & Partial<Pick<BoardColumnRecord, 'iconEmoji'>>,
  t: TFunction<'projects'>,
): string => {
  const name = column.systemNameKey ? t(`boardNames.column.${column.systemNameKey}`) : column.name
  return boardColumnDisplayName({ name, iconEmoji: column.iconEmoji })
}
