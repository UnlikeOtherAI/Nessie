import { useTranslation } from 'react-i18next'

import type { CommsEndpoint, CommsOverviewTeamMember } from '@nessie/schemas'
import type { CommsTeam } from '../../../facades/comms/teams'
import { FilterChipList } from './FilterChipList'
import { COMMS_INBOX_ALL_STATES, type CommsInboxCriteria, type CommsInboxCriterion } from '../../../facades/comms/inbox-criteria'

type ChipSources = {
  /** The filtered contact's name, read off the rows it narrowed the queue to. */
  contactLabel?: string
  endpoints: CommsEndpoint[]
  members: CommsOverviewTeamMember[]
  /** The filtered lifecycle stage's name, as the team's CRM lists it. */
  stageLabel?: string | undefined
  lifecycleLabel?: string | undefined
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
  if (criteria.contact) {
    chips.push({ key: 'contact', label: sources.contactLabel
      ? t('chips.contact', { name: sources.contactLabel }) : t('chips.contactUnknown') })
  }
  if (criteria.stage) {
    chips.push({ key: 'stage', label: sources.stageLabel
      ? t('chips.stage', { name: sources.stageLabel }) : t('chips.stageUnknown') })
  }
  if (criteria.search) chips.push({ key: 'search', label: t('chips.search', { query: criteria.search }) })
  if (criteria.lifecycle) chips.push({ key: 'lifecycle', label: sources.lifecycleLabel
    ? t('chips.stage', { name: sources.lifecycleLabel }) : t('chips.stageUnknown') })
  return (
    <FilterChipList
      chips={chips}
      className="shrink-0 border-b border-[color:var(--sep)] px-3 py-2"
      onRemove={onRemove}
    />
  )
}
