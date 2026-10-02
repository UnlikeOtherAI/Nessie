import type { TabBarItem } from '../../../primitives/TabBar'
import type { DesignerPageContext } from '../../../../facades/designer/types'
import type { AgentRecord } from '../../../../lib/api-client'
import type { TFunction } from 'i18next'
import { hasPersonalAgentTodoScope } from '@nessie/schemas'

/**
 * The agent page's tabs: what it is, what it is told, what it may use, its
 * specialists, what wakes it, what it has done, and how it is set up.
 * One strip, in the URL as `?tab=`, for every
 * reader — a manager edits in place, anybody else reads the same tabs.
 */
export const AGENT_PAGE_TABS = [
  'about',
  'instructions',
  'access',
  'todos',
  'sub-agents',
  'schedule',
  'activity',
  'settings',
] as const
export type AgentPageTab = (typeof AGENT_PAGE_TABS)[number]

const TAB_KEYS: Record<AgentPageTab, string> = {
  about: 'tabs.about',
  access: 'tabs.access',
  activity: 'tabs.activity',
  instructions: 'tabs.instructions',
  todos: 'tabs.todos',
  schedule: 'tabs.schedule',
  settings: 'tabs.settings',
  'sub-agents': 'tabs.subAgents',
}

/**
 * A built-in agent's operational reads — status, activity, conversations,
 * documents, its mailbox — are closed to everybody
 * (`isAgentAccessibleToActor` answers them with a 404). Personal-assistant
 * and private system-agent to-dos are separately scoped to their owner, and a global agent
 * holds no schedule. The Personal Assistant does, but each is its author's own
 * and lives on the Triggers tab of their own PA conversation, not on the one
 * page every member shares. So a built-in agent gets the tabs that resolve
 * from the entitled agent list alone, rendered like any other agent's with
 * nothing to change, and not tabs that could only ever report a failure.
 */
const BUILT_IN_TABS: readonly AgentPageTab[] = ['about', 'instructions', 'access', 'settings']
const DELIVERY_MANAGER_TABS: readonly AgentPageTab[] = [
  'about', 'instructions', 'access', 'sub-agents', 'settings',
]

export const isBuiltInAgent = (agent: Pick<AgentRecord, 'systemManaged'>): boolean =>
  agent.systemManaged === true

export const agentPageTabs = (
  agent: Pick<AgentRecord, 'systemManaged'> & Partial<Pick<AgentRecord, 'parentAgentId' | 'systemSlug' | 'agentKind' | 'todosEnabled'>>,
): readonly AgentPageTab[] => {
  if (!isBuiltInAgent(agent)) return agent.parentAgentId
    ? AGENT_PAGE_TABS.filter((tab) => tab !== 'sub-agents')
    : AGENT_PAGE_TABS
  const supported = agent.systemSlug === 'delivery-manager' ? DELIVERY_MANAGER_TABS : BUILT_IN_TABS
  return hasPersonalAgentTodoScope(agent) ? [...supported, 'todos'] : supported
}

export const agentPageTabItems = (
  tabs: readonly AgentPageTab[],
  t: TFunction<'agentPage'>,
): ReadonlyArray<TabBarItem<AgentPageTab>> =>
  tabs.map((tab) => ({ label: t(TAB_KEYS[tab]), value: tab }))

/**
 * Where each Design Assistant tool's control lives. The page shows that tab
 * before the assistant changes it, so a change is never made to a form the
 * person cannot see — the reason the old designer refused them outright on
 * any other tab.
 */
export const ASSISTANT_TOOL_TABS: Readonly<Record<string, AgentPageTab>> = {
  batch_toggle_tools: 'access',
  set_model: 'settings',
  set_name: 'settings',
  set_role: 'settings',
  set_system_prompt: 'instructions',
  set_tool_selection: 'access',
  toggle_tool: 'access',
}

/** The tool toggles, which an existing agent's Access tab writes itself. */
export const isAssistantToolToggle = (name: string): boolean =>
  ASSISTANT_TOOL_TABS[name] === 'access'

// Said to the person as "On this page I can …", and to the assistant as what
// it may change, so each reads as the end of that sentence.
const DESCRIPTION_KEYS: Record<AgentPageTab, string> = {
  about: 'assistant.context.about',
  access: 'assistant.context.access',
  activity: 'assistant.context.activity',
  instructions: 'assistant.context.instructions',
  todos: 'assistant.context.todos',
  schedule: 'assistant.context.schedule',
  settings: 'assistant.context.settings',
  'sub-agents': 'assistant.context.subAgents',
}

/**
 * What the assistant is told about the screen. Every tab offers the same
 * controls, because the page switches to the tab that holds the one being
 * changed.
 */
export const agentPageAssistantContext = (tab: AgentPageTab, t: TFunction<'agentPage'>): DesignerPageContext => ({
  actions: [t('assistant.actions.settings'), t('assistant.actions.instructions'), t('assistant.actions.access')],
  description: t(DESCRIPTION_KEYS[tab]),
  title: t('assistant.tabTitle', { tab: t(TAB_KEYS[tab]) }),
})

/** The create flow's context: the whole form is on one screen. */
export const newAgentAssistantContext = (t: TFunction<'agentPage'>): DesignerPageContext => ({
  actions: [
    t('assistant.actions.createSettings'),
    t('assistant.actions.createInstructions'),
    t('assistant.actions.createAccess'),
  ],
  description: t('assistant.newDescription'),
  title: t('assistant.newTitle'),
})
