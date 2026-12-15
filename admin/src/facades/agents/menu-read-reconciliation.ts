import type { AgentNavigationRecord } from '../../lib/navigation-read-projections'

export type AgentMenuRead = {
  data: AgentNavigationRecord[] | undefined
  fromLive: boolean
  updatedAt: number
}

// The default endpoint excludes both the PA and the managed system tier.
const isSystemTier = (agent: AgentNavigationRecord) =>
  agent.systemManaged === true || agent.agentKind === 'personal_assistant'

/** Each complete read replaces its scope; snapshots never outrank live data. */
export const reconcileAgentMenus = (visible: AgentMenuRead, all: AgentMenuRead) => {
  if (all.data !== undefined && (visible.data === undefined
    || (all.fromLive !== visible.fromLive ? all.fromLive : all.updatedAt >= visible.updatedAt))) {
    return { all: all.data, visible: all.data.filter((agent) => !isSystemTier(agent)) }
  }
  if (visible.data === undefined) return { all: undefined, visible: undefined }

  // A newer default list (including []) owns every non-system row. Only the
  // other endpoint's separate system tier can survive beside that list.
  const byId = new Map<string, AgentNavigationRecord>()
  for (const agent of all.data ?? []) if (isSystemTier(agent)) byId.set(agent.id, agent)
  for (const agent of visible.data) byId.set(agent.id, agent)
  return { all: [...byId.values()], visible: visible.data }
}
