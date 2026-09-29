import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { CommsEndpoint, CommsOverviewTeamMember } from '@nessie/schemas'
import type { CommsTeam } from '../../../facades/comms/teams'
import { Pill } from '../../primitives/Pill'
import { COMMS_INBOX_ALL_STATES, type CommsInboxCriteria, type CommsInboxCriterion } from './inbox-criteria'

type ChipSources = {
  endpoints: CommsEndpoint[]
  members: CommsOverviewTeamMember[]
  teams: CommsTeam[]
}

/**
 * Every criterion that narrows the queue beyond its view, as a chip that says
 * what it is and removes itself — so an Inbox opened from a Dashboard count
 * never looks like the whole Inbox.
 */
export const CommsInboxChips = ({ criteria, onRemove, sources }: {
  criteria: CommsInboxCriteria
  onRemove: (criterion: CommsInboxCriterion) => void
  sources: ChipSources
}) => {
  const { t } = useTranslation('comms')
  const chips: Array<{ key: CommsInboxCriterion; label: string }> = []
  // Open is the Inbox's own default and never a chip; every other state is.
  if (criteria.state) {
    chips.push({
      key: 'state',
      label: criteria.state === COMMS_INBOX_ALL_STATES
        ? t('filters.allStates') : t(`states.${criteria.state}`, { defaultValue: criteria.state }),
    })
  }
  if (criteria.team) {
    const name = sources.teams.find((team) => team.id === criteria.team)?.name
    chips.push({ key: 'team', label: name ? t('chips.team', { name }) : t('chips.teamUnknown') })
  }
  if (criteria.assignee) {
    const name = sources.members.find((member) => member.userId === criteria.assignee)?.label
    chips.push({ key: 'assignee', label: name ? t('chips.assignee', { name }) : t('chips.assigneeUnknown') })
  }
  if (criteria.endpoint) {
    const label = sources.endpoints.find((endpoint) => endpoint.id === criteria.endpoint)?.label
    chips.push({ key: 'endpoint', label: label ? t('chips.account', { name: label }) : t('chips.accountUnknown') })
  }
  if (criteria.search) chips.push({ key: 'search', label: t('chips.search', { query: criteria.search }) })
  if (chips.length === 0) return null
  return (
    <ul aria-label={t('chips.label')} className="flex shrink-0 flex-wrap gap-1.5 border-b border-[color:var(--sep)] px-3 py-2">
      {chips.map((chip) => (
        <li key={chip.key}>
          <Pill className="inline-flex max-w-full items-center gap-1" tone="outline" uppercase={false}>
            <span className="truncate">{chip.label}</span>
            <button
              aria-label={t('chips.remove', { label: chip.label })}
              className="-mr-1 flex h-4 w-4 items-center justify-center rounded-full hover:bg-[color:var(--overlay)]"
              onClick={() => onRemove(chip.key)}
              type="button"
            >
              <X aria-hidden="true" className="h-3 w-3" strokeWidth={2} />
            </button>
          </Pill>
        </li>
      ))}
    </ul>
  )
}
