import { triggerText } from '../../../lib/trigger-text'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../../lib/api-client'

/**
 * The agent and project filters of Automations › Schedules and triggers
 * (`?agent=`, `?project=`), as plain functions so the list and its tests
 * read one rule.
 */

/** One choice in the agent or project filter: an id and the name it reads as. */
export type TriggerFilterOption = { label: string; value: string }

/**
 * A trigger's project is its conversation's: ticket and document triggers
 * take their board and space from that channel's project too, and a trigger
 * with no conversation belongs to none.
 */
export const triggerProjectId = (
  trigger: Pick<AgentTriggerRecord, 'targetChannelId'>,
  channelsById: ReadonlyMap<string, Pick<ChannelRecord, 'projectId'>>,
): string | undefined =>
  trigger.targetChannelId ? channelsById.get(trigger.targetChannelId)?.projectId ?? undefined : undefined

export const matchesTriggerFilters = (
  trigger: Pick<AgentTriggerRecord, 'agentId' | 'targetChannelId'>,
  filters: { agent: string; project: string },
  channelsById: ReadonlyMap<string, Pick<ChannelRecord, 'projectId'>>,
): boolean =>
  (!filters.agent || trigger.agentId === filters.agent)
  && (!filters.project || triggerProjectId(trigger, channelsById) === filters.project)

const byLabel = (left: TriggerFilterOption, right: TriggerFilterOption): number =>
  left.label.localeCompare(right.label)

/**
 * The agents the triggers use, so the filter never offers a choice that
 * empties the list; one already chosen in the address stays choosable when
 * nothing matches it any more.
 */
export const triggerAgentOptions = (
  triggers: ReadonlyArray<Pick<AgentTriggerRecord, 'agentId'>>,
  agentsById: ReadonlyMap<string, Pick<AgentRecord, 'name'>>,
  selected: string,
): TriggerFilterOption[] => {
  const ids = new Set(triggers.flatMap((trigger) => (trigger.agentId ? [trigger.agentId] : [])))
  if (selected) ids.add(selected)
  return [...ids]
    .map((id) => ({ label: agentsById.get(id)?.name ?? triggerText('filters.agentHidden'), value: id }))
    .sort(byLabel)
}

/** The projects the triggers' conversations belong to, on the same terms. */
export const triggerProjectOptions = (
  triggers: ReadonlyArray<Pick<AgentTriggerRecord, 'targetChannelId'>>,
  channelsById: ReadonlyMap<string, Pick<ChannelRecord, 'projectId'>>,
  projectNames: ReadonlyMap<string, string>,
  selected: string,
): TriggerFilterOption[] => {
  const ids = new Set(triggers.flatMap((trigger) => {
    const projectId = triggerProjectId(trigger, channelsById)
    return projectId ? [projectId] : []
  }))
  if (selected) ids.add(selected)
  return [...ids]
    .map((id) => ({ label: projectNames.get(id) ?? triggerText('filters.projectHidden'), value: id }))
    .sort(byLabel)
}
