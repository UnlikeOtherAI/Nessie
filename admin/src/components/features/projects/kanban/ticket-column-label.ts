import type { TaskSearchRecord } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { projectBoardColumnName } from '../../../../facades/boards/board-name-presentation'
import { statusLabel } from './kanban-config'

/** A dependency has the same label in the picker and in the saved row. */
export const ticketColumnLabel = (
  ticket: Pick<TaskSearchRecord, 'columnName' | 'columnSystemNameKey' | 'status'>, t: TFunction<'projects'>,
) => ticket.columnName
  ? projectBoardColumnName({ name: ticket.columnName, systemNameKey: ticket.columnSystemNameKey ?? null }, t)
  : statusLabel(ticket.status, t)
