import {
  TicketChangedStoredConfigSchema,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useBoardTaskTypes } from '../../../facades/task-types/hooks'
import { useProjectBoards } from '../../../facades/boards/hooks'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import type { KeyValueItem } from '../../shared/KeyValueList'
import { TICKET_FOLLOW_KIND_OPTIONS } from './ticket-trigger-form'
import { projectBoardColumnName } from '../../../facades/boards/board-name-presentation'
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
  const projectId = isTicket ? channel?.projectId ?? undefined : undefined
  const { data: boards = [] } = useProjectBoards(projectId)
  const parsed = TicketChangedStoredConfigSchema.safeParse(trigger.config)
  const { data: types = [] } = useBoardTaskTypes(
    projectId, isTicket && parsed.success ? parsed.data.boardId : undefined,
  )
  if (!isTicket) return []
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
      value: config.admission === 'manual' ? t('ticket.manual')
        : config.admission === 'assignment_and_column' ? [t('ticket.both'), ...pickup.map(columnName)].join(' · ')
        : pickup.length > 0
        ? t(config.pickup?.assignOnPickup ? 'ticket.facts.startsAndAssigns' : 'ticket.facts.starts', {
            columns: pickup.map(columnName).join(', '),
          })
        : config.onAssignment ? t('ticket.onAssignment') : t('ticket.facts.neverStarts'),
    },
    ...(config.typeIds.length > 0 ? [{ label: t('ticket.typesTitle'), value: config.typeIds
      .map((id) => types.find((type) => type.id === id)?.name ?? t('ticket.facts.configNeedsAttention')).join(', ') }] : []),
    { label: t('ticket.facts.wakesOn'), value: follows.length > 0 ? follows.join(', ') : t('ticket.facts.nothing') },
    ...(config.follow.includeSourceEvents
      ? [{ label: t('ticket.facts.connectedBoard'), value: t('ticket.facts.connectedBoardWake') }]
      : []),
    { label: t('ticket.facts.endsWork'), value: ends.length > 0
      ? t('ticket.facts.ends', { columns: ends.join(', ') }) : t('ticket.facts.never') },
    ...(config.admission !== 'assignment_and_column' && config.onAssignment && pickup.length > 0
      ? [{ label: t('ticket.facts.startsWork'), value: t('ticket.onAssignment') }] : []),
  ]
}
