import type { PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { AdminOverviewItem, AgentTriggerRecord } from '@nessie/schemas'
import { loadDisabledModelPairs, modelPairKey, organizationTeamsWhere } from '@nessie/team-admin'

import { listCompanyAccounts } from './accounts/account-reads.js'
import type { AccountViewer } from './accounts/account-sources.js'
import { countedAgentWhere } from './agent-model-pins.js'

/**
 * The counts behind Admin › Overview, one small read each. Every one names the
 * same set the page it opens shows, so a number on the Overview is the number
 * a person finds when they follow it. None of them names a person, an agent or
 * a mailbox: the page that acts does that, under its own gate.
 */

type OverviewItem<K extends AdminOverviewItem['kind']> = Extract<AdminOverviewItem, { kind: K }>

// Work held for offline computers is listed per trigger, busiest first; past a
// handful the Automations list is the better doorway than a longer Overview.
const MAX_WAITING_TRIGGERS = 5

/** Stopped means it cannot run until somebody acts: an error, or a sign-in to redo. */
const STOPPED_STATUSES = new Set<AgentTriggerRecord['status']>(['error', 'needs_reauthorization'])

export const stoppedSchedules = (
  triggers: readonly AgentTriggerRecord[],
): OverviewItem<'schedules_stopped'> | null => {
  const stopped = triggers.filter((trigger) => STOPPED_STATUSES.has(trigger.status))
  const [only] = stopped
  if (!only) return null
  return {
    count: stopped.length,
    kind: 'schedules_stopped',
    needsSignIn: stopped.filter((trigger) => trigger.status === 'needs_reauthorization').length,
    ...(stopped.length === 1 ? { triggerId: only.id } : {}),
  }
}

/**
 * Tickets an agent's standing machine access is holding because the computers
 * it may use are offline — bound to one that went away, or queued because
 * every one of them is. Counted per trigger the caller may see.
 */
export const workWaitingForComputers = async (
  prisma: PrismaClient,
  organizationId: string,
  triggers: readonly AgentTriggerRecord[],
): Promise<Array<OverviewItem<'work_waiting_for_computer'>>> => {
  if (triggers.length === 0) return []
  const names = new Map(triggers.map((trigger) => [trigger.id, trigger.name ?? 'Untitled trigger']))
  const grouped = await prisma.agentTicketWork.groupBy({
    _count: { _all: true },
    by: ['triggerId'],
    where: {
      OR: [
        { stateReason: 'machine_offline', status: 'waiting_machine' },
        { stateReason: 'queued_machines_offline', status: 'queued' },
      ],
      organizationId,
      triggerId: { in: [...names.keys()] },
    },
  })
  return grouped
    .flatMap((row) => (row.triggerId && names.has(row.triggerId)
      ? [{
          kind: 'work_waiting_for_computer' as const,
          tickets: row._count._all,
          triggerId: row.triggerId,
          triggerName: names.get(row.triggerId) ?? 'Untitled trigger',
        }]
      : []))
    .sort((left, right) => right.tickets - left.tickets || left.triggerName.localeCompare(right.triggerName))
    .slice(0, MAX_WAITING_TRIGGERS)
}

/**
 * The company's accounts whose status word is Needs attention, one item per
 * team and one for the organisation's own. Read through the accounts read
 * model rather than its stores, so every kind it projects at a team's or the
 * organisation's scope is counted — a team's cloud browser account as much as
 * its shared mailboxes — and each count is what Company connections lists
 * at the scope the row opens.
 */
export const companyAccountsNeedingAttention = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
): Promise<Array<OverviewItem<'accounts_need_attention'>>> => {
  const counts = new Map<string | null, number>()
  for (const account of await listCompanyAccounts(prisma, viewer)) {
    if (account.status.word !== 'needs_attention') continue
    const teamId = account.owner.kind === 'team' ? account.owner.teamId : null
    counts.set(teamId, (counts.get(teamId) ?? 0) + 1)
  }
  // Each team's item, then the organisation's own.
  const teams = [...counts].flatMap(([teamId, count]) => (teamId
    ? [{ count, kind: 'accounts_need_attention' as const, teamId }]
    : []))
  const organisation = counts.get(null)
  return organisation ? [...teams, { count: organisation, kind: 'accounts_need_attention' }] : teams
}

/** Automatic team access rules still on, whose grant needs re-authorising. */
export const automaticAccessNeedingReauthorization = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<OverviewItem<'automatic_access_needs_reauthorization'> | null> => {
  const rules = await prisma.automaticMembershipRule.findMany({
    select: { id: true },
    take: 2,
    where: { domain: { organizationId }, enabled: true, healthState: 'needs_reauthorization' },
  })
  const [only] = rules
  if (!only) return null
  const count = rules.length === 1
    ? 1
    : await prisma.automaticMembershipRule.count({
      where: { domain: { organizationId }, enabled: true, healthState: 'needs_reauthorization' },
    })
  return {
    count,
    kind: 'automatic_access_needs_reauthorization',
    ...(count === 1 ? { ruleId: only.id } : {}),
  }
}

/** How many of these pairs agents still run on, and how many agents that is. */
const pinnedToPairs = async (
  prisma: PrismaClient,
  where: { organizationId: string; teamId: string },
  pairs: ReadonlySet<string>,
): Promise<{ agents: number; models: number }> => {
  if (pairs.size === 0) return { agents: 0, models: 0 }
  const grouped = await prisma.agent.groupBy({
    _count: { _all: true },
    by: ['provider', 'model'],
    where: { ...countedAgentWhere(where), model: { not: null }, provider: { not: null } },
  })
  let agents = 0
  let models = 0
  for (const row of grouped) {
    if (!row.provider || !row.model || !pairs.has(modelPairKey(row.provider, row.model))) continue
    agents += row._count._all
    models += 1
  }
  return { agents, models }
}

/** Models the organisation turned off that its agents still run on. */
export const organisationModelsDisabledInUse = async (
  prisma: PrismaClient,
  organizationId: string,
  /** The selected team: its agents are the ones counted. */
  teamId: string,
): Promise<OverviewItem<'models_disabled_in_use'> | null> => {
  const used = await pinnedToPairs(
    prisma, { organizationId, teamId }, await loadDisabledModelPairs(prisma, organizationId),
  )
  return used.models > 0 ? { ...used, kind: 'models_disabled_in_use' } : null
}

/**
 * Models a team turned off that its own agents still run on. A pair the
 * organisation turned off is the organisation's item, never repeated per team,
 * as the team's catalogue leaves it out too.
 */
export const teamModelsDisabledInUse = async (
  prisma: PrismaClient,
  organizationId: string,
  /** The selected team: only its own decisions and agents are counted. */
  teamId: string,
): Promise<Array<OverviewItem<'models_disabled_in_use'>>> => {
  const team = await prisma.team.findFirst({
    select: { id: true },
    where: { id: teamId, ...organizationTeamsWhere(organizationId) },
  })
  if (!team) return []
  const rows = await prisma.operationReceipt.findMany({
    select: { operationKey: true, payload: true, scopeId: true },
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.TEAM_INFERENCE_MODEL_AVAILABILITY,
      scopeId: teamId,
      status: 'disabled',
    },
  })
  if (rows.length === 0) return []
  const organisationOff = await loadDisabledModelPairs(prisma, organizationId)
  const byTeam = new Map<string, Set<string>>()
  for (const row of rows) {
    const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? row.payload as Record<string, unknown>
      : {}
    const [keyProvider, ...keyModelParts] = row.operationKey.split('\x1f')
    const provider = typeof payload.provider === 'string' ? payload.provider : (keyProvider ?? '')
    const model = typeof payload.model === 'string' ? payload.model : keyModelParts.join('\x1f')
    if (!provider || !model) continue
    const pair = modelPairKey(provider, model)
    if (organisationOff.has(pair)) continue
    const pairs = byTeam.get(row.scopeId) ?? new Set<string>()
    pairs.add(pair)
    byTeam.set(row.scopeId, pairs)
  }
  const items: Array<OverviewItem<'models_disabled_in_use'>> = []
  for (const [teamId, pairs] of byTeam) {
    const used = await pinnedToPairs(prisma, { organizationId, teamId }, pairs)
    if (used.models > 0) items.push({ ...used, kind: 'models_disabled_in_use', teamId })
  }
  return items
}
