import type { TabBarItem } from '../../../primitives/TabBar'
import type { DesignerPageContext } from '../../../../facades/designer/types'
import type { AgentRecord } from '../../../../lib/api-client'
import type { TFunction } from 'i18next'
import { hasPersonalAgentTodoScope } from '@nessie/schemas'

/**
 * The agent page's strip: what the agent is and how it is set up, the skills
 * it may use, its to-dos, its specialists, what wakes it, and Advanced — the
 * way into what is opened rarely. One strip, in the URL as `?tab=`, for every
 * reader: a manager edits in place, anybody else reads the same tabs.
 *
 * What wakes it is named Triggers, as a conversation's tab is: a schedule is
 * one kind of trigger beside webhooks, events and manual starts. Its id stays
 * `schedule`, so `?tab=schedule` links written under the old name still open it.
 */
export const AGENT_PAGE_TABS = ['about', 'skills', 'todos', 'sub-agents', 'schedule', 'advanced'] as const
export type AgentPageTab = (typeof AGENT_PAGE_TABS)[number]

/**
 * What Advanced opens, each one level under it and each its own address
 * (`?tab=access`), so Back, a reload and a shared link land on the surface and
 * a link written before Advanced existed still opens what it named.
 */
export const AGENT_ADVANCED_SURFACES = ['documents', 'memories', 'access', 'activity'] as const
export type AgentAdvancedSurface = (typeof AGENT_ADVANCED_SURFACES)[number]

/** Everything `?tab=` may name: a tab of the strip, or a surface Advanced opens. */
export type AgentPageView = AgentPageTab | AgentAdvancedSurface

/**
 * Tabs the page had before About absorbed them. `useTabParam` reads a value it
 * does not know as the fallback, which is About — where the instructions, the
 * name and the model now are — so these addresses keep working without a
 * redirect. Listed so the promise is written down and tested.
 */
export const RETIRED_AGENT_TABS = ['instructions', 'settings'] as const

const TAB_KEYS: Record<AgentPageView, string> = {
  about: 'tabs.about',
  access: 'tabs.access',
  activity: 'tabs.activity',
  advanced: 'tabs.advanced',
  documents: 'tabs.documents',
  memories: 'tabs.memories',
  skills: 'tabs.skills',
  todos: 'tabs.todos',
  schedule: 'tabs.schedule',
  'sub-agents': 'tabs.subAgents',
}

/**
 * A built-in agent's operational reads — status, activity, conversations,
 * documents, its mailbox — are closed to everybody
 * (`isAgentAccessibleToActor` answers them with a 404). Personal-assistant
 * and private system-agent to-dos are separately scoped to their owner. A
 * built-in agent gets the tabs supported by its entitled reads, with private
 * to-dos available on that owner's page, and Advanced opens Access alone.
 */
const BUILT_IN_SURFACES: readonly AgentAdvancedSurface[] = ['access']

export const isBuiltInAgent = (agent: Pick<AgentRecord, 'systemManaged'>): boolean =>
  agent.systemManaged === true

type TabAgent = Pick<AgentRecord, 'systemManaged'> & Partial<Pick<AgentRecord,
  'parentAgentId' | 'systemSlug' | 'agentKind' | 'todosEnabled'>>

/** The strip this agent's page draws, in the strip's own order. */
export const agentPageTabs = (agent: TabAgent, hasManagedSources = false): readonly AgentPageTab[] => {
  if (!isBuiltInAgent(agent)) return agent.parentAgentId
    ? AGENT_PAGE_TABS.filter((tab) => tab !== 'sub-agents')
    : AGENT_PAGE_TABS
  const supported = new Set<AgentPageTab>(['about', 'skills', 'advanced'])
  if (hasPersonalAgentTodoScope(agent)) supported.add('todos')
  if (hasManagedSources) supported.add('schedule')
  if (agent.systemSlug === 'delivery-manager') supported.add('sub-agents')
  return AGENT_PAGE_TABS.filter((tab) => supported.has(tab))
}

/** What this agent's Advanced tab opens. */
export const agentAdvancedSurfaces = (agent: TabAgent): readonly AgentAdvancedSurface[] =>
  isBuiltInAgent(agent) ? BUILT_IN_SURFACES : AGENT_ADVANCED_SURFACES

/** Every value `?tab=` resolves to on this agent's page; anything else reads as About. */
export const agentPageViews = (agent: TabAgent, hasManagedSources = false): readonly AgentPageView[] =>
  [...agentPageTabs(agent, hasManagedSources), ...agentAdvancedSurfaces(agent)]

export const isAdvancedSurface = (view: AgentPageView): view is AgentAdvancedSurface =>
  AGENT_ADVANCED_SURFACES.some((surface) => surface === view)

/** The strip's selected tab: a surface is shown under Advanced. */
export const agentPageTabOf = (view: AgentPageView): AgentPageTab =>
  isAdvancedSurface(view) ? 'advanced' : view

export const agentPageViewLabel = (view: AgentPageView, t: TFunction<'agentPage'>): string => t(TAB_KEYS[view])

export const agentPageTabItems = (
  tabs: readonly AgentPageTab[],
  t: TFunction<'agentPage'>,
): ReadonlyArray<TabBarItem<AgentPageTab>> =>
  tabs.map((tab) => ({ label: t(TAB_KEYS[tab]), value: tab }))

/**
 * Where each Design Assistant tool's control lives. The page shows that view
 * before the assistant changes it, so a change is never made to a form the
 * person cannot see — the reason the old designer refused them outright on
 * any other tab.
 */
export const ASSISTANT_TOOL_TABS: Readonly<Record<string, AgentPageView>> = {
  batch_toggle_tools: 'access',
  set_model: 'about',
  set_name: 'about',
  set_role: 'about',
  set_system_prompt: 'about',
  set_tool_selection: 'access',
  toggle_tool: 'access',
}

/** The tool toggles, which an existing agent's Access writes itself. */
export const isAssistantToolToggle = (name: string): boolean =>
  ASSISTANT_TOOL_TABS[name] === 'access'

// Said to the person as "On this page I can …", and to the assistant as what
// it may change, so each reads as the end of that sentence.
const DESCRIPTION_KEYS: Record<AgentPageView, string> = {
  about: 'assistant.context.about',
  access: 'assistant.context.access',
  activity: 'assistant.context.activity',
  advanced: 'assistant.context.advanced',
  documents: 'assistant.context.documents',
  memories: 'assistant.context.memories',
  skills: 'assistant.context.skills',
  todos: 'assistant.context.todos',
  schedule: 'assistant.context.schedule',
  'sub-agents': 'assistant.context.subAgents',
}

/**
 * What the assistant is told about the screen. Every view offers the same
 * controls, because the page switches to the view that holds the one being
 * changed.
 */
export const agentPageAssistantContext = (view: AgentPageView, t: TFunction<'agentPage'>): DesignerPageContext => ({
  actions: [t('assistant.actions.settings'), t('assistant.actions.instructions'), t('assistant.actions.access')],
  description: t(DESCRIPTION_KEYS[view]),
  // A surface is one level under Advanced, not a tab: the assistant repeats this to the person.
  title: isAdvancedSurface(view)
    ? t('assistant.surfaceTitle', { advanced: t(TAB_KEYS.advanced), surface: t(TAB_KEYS[view]) })
    : t('assistant.tabTitle', { tab: t(TAB_KEYS[view]) }),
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
