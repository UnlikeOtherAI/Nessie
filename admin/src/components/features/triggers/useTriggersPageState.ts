import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { UseQueryResult } from '@tanstack/react-query'
import { useTriggers } from '../../../facades/triggers/hooks'
import { useAgents } from '../../../facades/agents/hooks'
import { useChannels } from '../../../facades/channels/hooks'
import { usePersonalAssistant } from '../../../facades/personal-assistant/hooks'
import {
  useWorkflowInstallations,
  useWorkflowTemplates,
} from '../../../facades/workflows/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import type {
  AgentRecord,
  AgentTriggerRecord,
  ChannelRecord,
  WorkflowInstallationRecord,
  WorkflowTemplateRecord,
} from '../../../lib/api-client'
import {
  formatTriggerTarget,
  type TriggerRegistryMaps,
} from './trigger-presentation'
import {
  matchesTriggerFilters,
  triggerAgentOptions,
  triggerProjectOptions,
  type TriggerFilterOption,
} from './trigger-filters'

type CreateTarget =
  | { targetKind: 'agent'; agentId: string; targetChannelId?: string }
  | { targetKind: 'workflow'; workflowInstallationId: string }
  | undefined

export type TriggerStatusFilter = 'all' | AgentTriggerRecord['status']

// The four segments the status strip offers, and what `?status=` is validated
// against — a status the strip does not list (needs_reauthorization) reads as
// All rather than silently emptying the list.
export const TRIGGER_STATUS_FILTERS: readonly TriggerStatusFilter[] = [
  'all',
  'active',
  'paused',
  'error',
]
export type TriggerTypeFilter = 'all' | AgentTriggerRecord['type']

// The type select's own segments, and what `?type=` is validated against —
// mirrors `TRIGGER_STATUS_FILTERS` beside it, so an unknown or absent value
// reads as All rather than emptying the list.
export const TRIGGER_TYPE_FILTERS: readonly TriggerTypeFilter[] = [
  'all',
  'manual',
  'scheduled',
  'interval',
  'webhook',
  'event',
  'ticket_changed',
  'document_changed',
]

export type TriggerStatusCounts = Record<TriggerStatusFilter, number>

export type TriggerRegistry = {
  agents: AgentRecord[]
  channels: ChannelRecord[]
  registry: TriggerRegistryMaps
  workflowInstallations: WorkflowInstallationRecord[]
  workflowTemplates: WorkflowTemplateRecord[]
}

/**
 * What a trigger's target *is*, resolved to names. Both the list and a single
 * trigger's screen need it — a row says "Agent X in #general" and so does the
 * detail's fact list — so it is one hook rather than a prop threaded down a
 * column browser that no longer exists.
 */
export const useTriggerRegistry = (): TriggerRegistry => {
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const { data: listedAgents = [] } = useAgents()
  // The agents list leaves out the Personal Assistant, which holds triggers
  // too — each its author's own, in their own PA conversation — so its record
  // comes from the viewer's own PA read, last, after every ordinary agent.
  const { data: personalAssistant } = usePersonalAssistant()
  const personalAssistantAgent = personalAssistant?.agent ?? null
  const agents = useMemo(
    () => personalAssistantAgent && !listedAgents.some((agent) => agent.id === personalAssistantAgent.id)
      ? [...listedAgents, personalAssistantAgent]
      : listedAgents,
    [listedAgents, personalAssistantAgent],
  )
  const { data: channels = [] } = useChannels()
  const { data: workflowInstallations = [] } = useWorkflowInstallations(isOrganizationAdmin)
  const { data: workflowTemplates = [] } = useWorkflowTemplates(isOrganizationAdmin)

  const agentsById = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents],
  )
  const channelsById = useMemo(
    () => new Map(channels.map((channel) => [channel.id, channel])),
    [channels],
  )
  const workflowInstallationsById = useMemo(
    () =>
      new Map(
        workflowInstallations.map((installation) => [installation.id, installation]),
      ),
    [workflowInstallations],
  )
  const workflowTemplatesById = useMemo(
    () => new Map(workflowTemplates.map((template) => [template.id, template])),
    [workflowTemplates],
  )
  const registry = useMemo<TriggerRegistryMaps>(
    () => ({
      agentsById,
      channelsById,
      workflowInstallationsById,
      workflowTemplatesById,
    }),
    [agentsById, channelsById, workflowInstallationsById, workflowTemplatesById],
  )

  return { agents, channels, registry, workflowInstallations, workflowTemplates }
}

export type TriggersPageState = TriggerRegistry & {
  /** `?agent=`: only this agent's triggers (an agent's Schedule tab links here). */
  agentFilter: string
  agentOptions: TriggerFilterOption[]
  defaultCreateTarget: CreateTarget
  filteredTriggers: AgentTriggerRecord[]
  isCreateDialogOpen: boolean
  /** The triggers read has not settled; the list shows a skeleton, not "none yet". */
  isPending: boolean
  /** `?project=`: only triggers whose conversation belongs to this project. */
  projectFilter: string
  projectOptions: TriggerFilterOption[]
  searchQuery: string
  setAgentFilter: (agentId: string) => void
  setCreateDialogOpen: (open: boolean) => void
  setProjectFilter: (projectId: string) => void
  setSearchQuery: (query: string) => void
  setStatusFilter: (filter: TriggerStatusFilter) => void
  setTypeFilter: (filter: TriggerTypeFilter) => void
  statusCounts: TriggerStatusCounts
  statusFilter: TriggerStatusFilter
  totalCount: number
  triggersQuery: UseQueryResult<AgentTriggerRecord[]>
  typeFilter: TriggerTypeFilter
}

export const useTriggersPageState = (): TriggersPageState => {
  // The four organisation-management reads stay gated on this flag; the page's refusal is
  // <OrganizationAdminGate>, which asks the same question of the same session.
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const triggersQuery = useTriggers(isOrganizationAdmin)
  // Memoised: the empty-array fallback would otherwise be a fresh literal on
  // every render, and the sort/filter memos below key off this identity.
  const triggers = useMemo(() => triggersQuery.data ?? [], [triggersQuery.data])
  const triggersPending = triggersQuery.isPending
  const directory = useTriggerRegistry()
  const { registry } = directory
  const { data: projects = [] } = useProjects()
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  // The search phrase and the status/type/agent/project narrowing are all part
  // of what the list shows, so they live in the URL:
  // `/admin/automations?agent=<id>` is linkable and survives a refresh, and
  // Back leaves the page rather than undoing the filter
  // (docs/navigation/overview.md §1). An agent's own schedules are on its
  // Schedule tab, which links here with `?agent=` for the rest of Automations.
  const [searchParams, setSearchParams] = useSearchParams()
  const searchQuery = searchParams.get('search') ?? ''
  const agentFilter = searchParams.get('agent') ?? ''
  const projectFilter = searchParams.get('project') ?? ''
  const setParam = useCallback(
    (name: 'agent' | 'project' | 'search', next: string) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current)
          if (next) params.set(name, next)
          else params.delete(name)
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  const setSearchQuery = useCallback((next: string) => setParam('search', next), [setParam])
  const setAgentFilter = useCallback((next: string) => setParam('agent', next), [setParam])
  const setProjectFilter = useCallback((next: string) => setParam('project', next), [setParam])
  const [statusFilter, setStatusFilter] = useTabParam('status', TRIGGER_STATUS_FILTERS, 'all')
  const [typeFilter, setTypeFilter] = useTabParam('type', TRIGGER_TYPE_FILTERS, 'all')

  // Soonest-to-fire first, so the list itself answers "what runs next" and no
  // separate queue section is needed; triggers with nothing scheduled follow
  // alphabetically.
  const sortedTriggers = useMemo(
    () =>
      [...triggers].sort((left, right) => {
        const leftNext = left.enabled && left.nextRunAt ? left.nextRunAt : undefined
        const rightNext = right.enabled && right.nextRunAt ? right.nextRunAt : undefined
        if (leftNext && rightNext) return leftNext.localeCompare(rightNext)
        if (leftNext) return -1
        if (rightNext) return 1
        return (left.name ?? left.type).localeCompare(right.name ?? right.type)
      }),
    [triggers],
  )

  const filteredTriggers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return sortedTriggers.filter((trigger) => {
      if (statusFilter !== 'all' && trigger.status !== statusFilter) return false
      if (typeFilter !== 'all' && trigger.type !== typeFilter) return false
      if (!matchesTriggerFilters(trigger, { agent: agentFilter, project: projectFilter }, registry.channelsById)) {
        return false
      }
      if (!query) return true

      const haystack = [
        trigger.name ?? '',
        trigger.description ?? '',
        trigger.type,
        formatTriggerTarget(trigger, registry),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(query)
    })
  }, [agentFilter, projectFilter, registry, searchQuery, sortedTriggers, statusFilter, typeFilter])

  const agentOptions = useMemo<TriggerFilterOption[]>(
    () => triggerAgentOptions(triggers, registry.agentsById, agentFilter),
    [agentFilter, registry, triggers],
  )
  const projectOptions = useMemo<TriggerFilterOption[]>(
    () => triggerProjectOptions(
      triggers,
      registry.channelsById,
      new Map<string, string>(projects.map((project) => [project.id, project.name])),
      projectFilter,
    ),
    [projectFilter, projects, registry, triggers],
  )

  const statusCounts = useMemo<TriggerStatusCounts>(
    () => ({
      all: sortedTriggers.length,
      active: sortedTriggers.filter((trigger) => trigger.status === 'active').length,
      paused: sortedTriggers.filter((trigger) => trigger.status === 'paused').length,
      error: sortedTriggers.filter((trigger) => trigger.status === 'error').length,
      needs_reauthorization: sortedTriggers.filter(
        (trigger) => trigger.status === 'needs_reauthorization',
      ).length,
    }),
    [sortedTriggers],
  )

  // A list narrowed to one agent creates for that agent; otherwise a new
  // trigger starts unscoped. An agent's own Schedule tab opens the editor in
  // place, so nothing reaches this page to pre-open it.
  const defaultCreateTarget = useMemo<CreateTarget>(
    () => (agentFilter ? { targetKind: 'agent' as const, agentId: agentFilter } : undefined),
    [agentFilter],
  )

  return {
    ...directory,
    agentFilter,
    agentOptions,
    defaultCreateTarget,
    filteredTriggers,
    isCreateDialogOpen: createDialogOpen,
    // A disabled query reports `pending` forever, so a non-owner (whose
    // refusal is <OrganizationAdminGate>) must not read as loading.
    isPending: isOrganizationAdmin && triggersPending,
    projectFilter,
    projectOptions,
    searchQuery,
    setAgentFilter,
    setCreateDialogOpen,
    setProjectFilter,
    setSearchQuery,
    setStatusFilter,
    setTypeFilter,
    statusCounts,
    statusFilter,
    totalCount: sortedTriggers.length,
    triggersQuery,
    typeFilter,
  }
}
