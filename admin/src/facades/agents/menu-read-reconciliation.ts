import type { AgentNavigationRecord } from '../../lib/navigation-read-projections'

// The default endpoint excludes both the PA and the managed system tier.
const isSystemTier = (agent: AgentNavigationRecord) =>
  agent.systemManaged === true || agent.agentKind === 'personal_assistant'

/** Both menus from the one `?scope=all` read: `visible` is it without the system tier. */
export const menusFromAll = (all: AgentNavigationRecord[] | undefined) => ({
  all,
  visible: all?.filter((agent) => !isSystemTier(agent)),
})
