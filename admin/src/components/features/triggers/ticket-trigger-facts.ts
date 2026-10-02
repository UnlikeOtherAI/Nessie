import {
  TicketChangedStoredConfigSchema,
  TicketQuietWakeMinutesSchema,
  TicketWaitingMachineHoursSchema,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useProjectBoards } from '../../../facades/boards/hooks'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import type { KeyValueItem } from '../../shared/KeyValueList'
import { TICKET_FOLLOW_KIND_OPTIONS } from './ticket-trigger-form'
import { projectBoardColumnName } from '../projects/board-name-presentation'
import { triggerText } from '../../../lib/trigger-text'
import type { TriggerRegistryMaps } from './trigger-presentation'

/**
 * A ticket trigger's facts on its own page, named from its board: which board,
 * which columns start and end the work, and what wakes the agent while it is
 * live. The stored config holds ids (the server resolved them), so the names
 * come from the board of the trigger's channel's project.
 */
export const useTicketTriggerFacts = (
  trigger: AgentTriggerRecord,
  registry: TriggerRegistryMaps,
): KeyValueItem[] => {
  const { t } = useTranslation('triggers')
  const { t: tProjects } = useTranslation('projects')
  const channel = trigger.targetChannelId ? registry.channelsById.get(trigger.targetChannelId) : undefined
  const isTicket = trigger.type === 'ticket_changed'
  const { data: boards = [] } = useProjectBoards(isTicket ? channel?.projectId : undefined)
  if (!isTicket) return []
  const parsed = TicketChangedStoredConfigSchema.safeParse(trigger.config)
  if (!parsed.success) return [{ label: t('ticket.board'), value: t('ticket.facts.configNeedsAttention') }]
  const config = parsed.data
  const board = boards.find((candidate) => candidate.id === config.boardId)
  const columnName = (id: string) => {
    const column = board?.columns.find((candidate) => candidate.id === id)
    return column ? projectBoardColumnName(column, tProjects) : t('ticket.facts.removedColumn')
  }
  const pickup = config.pickup?.columnIds ?? []
  const ends = config.endOn.map((end) =>
    'id' in end ? columnName(end.id) : end.category === 'todo'
      ? t('ticket.anyTodoColumn') : t('ticket.anyDoneColumn'))
  const follows = TICKET_FOLLOW_KIND_OPTIONS
    .filter(({ kind }) => config.follow.kinds.includes(kind))
    .map(({ kind }) => t(`ticket.followKinds.${kind}`).toLowerCase())
  return [
    { label: t('ticket.board'), value: board?.name ?? t('ticket.facts.unavailableBoard') },
    {
      label: t('ticket.facts.startsWork'),
      value: pickup.length > 0
        ? t(config.pickup?.assignOnPickup ? 'ticket.facts.startsAndAssigns' : 'ticket.facts.starts', {
            columns: pickup.map(columnName).join(', '),
          })
        : t('ticket.facts.neverStarts'),
    },
    { label: t('ticket.facts.wakesOn'), value: follows.length > 0 ? follows.join(', ') : t('ticket.facts.nothing') },
    ...(config.follow.includeSourceEvents
      ? [{ label: t('ticket.facts.connectedBoard'), value: t('ticket.facts.connectedBoardWake') }]
      : []),
    { label: t('ticket.facts.endsWork'), value: ends.length > 0
      ? t('ticket.facts.ends', { columns: ends.join(', ') }) : t('ticket.facts.never') },
    { label: t('ticket.quietWakeTitle'), value: quietWakeFact(config.quietWakeMinutes) },
    { label: t('ticket.facts.offlineMachine'), value: waitingMachineFact(config.waitingMachineHours) },
  ]
}

/** How long work waits for its own machine to reconnect before another machine may take it. */
const waitingMachineFact = (stored: unknown): string => {
  const parsed = TicketWaitingMachineHoursSchema.safeParse(stored)
  const hours = parsed.success ? parsed.data : TicketWaitingMachineHoursSchema.parse(undefined)
  return triggerText(hours === 1 ? 'ticket.facts.waitingOneHour' : 'ticket.facts.waitingHours', { count: hours })
}

/** The quiet wake as the page says it: when live work nothing else will wake is checked on. */
const quietWakeFact = (stored: unknown): string => {
  const parsed = TicketQuietWakeMinutesSchema.safeParse(stored)
  const minutes = parsed.success ? parsed.data : TicketQuietWakeMinutesSchema.parse(undefined)
  return minutes === null
    ? triggerText('ticket.facts.off')
    : triggerText('ticket.facts.quietAfter', { count: minutes })
}
