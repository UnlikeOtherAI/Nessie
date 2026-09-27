import { type ReactNode, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentMessage, AgentMessagePage } from '@nessie/schemas'
import {
  useAgentActivity,
  useAgentChildren,
  useAgentStatus,
} from '../../../facades/agents/hooks'
import { agentKeys } from '../../../facades/agents/keys'
import { usePagedList, usePagedListReset } from '../../../facades/pagination/usePagedList'
import type { AgentRecord } from '../../../lib/api-client'
import { useTabParam } from '../../../navigation/useTabParam'
import { SectionLabel } from '../../primitives/SectionLabel'
import { TabBar, type TabBarItem } from '../../primitives/TabBar'
import { EmptyState } from '../../shared/EmptyState'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { AgentBrowserPanel } from '../browser-cloud/AgentBrowserPanel'
import { AgentAvailableTools } from './AgentAvailableTools'
import { AgentDocumentsTab } from './AgentDocumentsTab'
import { AgentConversationList } from './conversations/AgentConversationList'
import { AgentMessagePreview } from './AgentMessagePreview'
import { AgentRunFailuresPanel } from './AgentRunFailuresPanel'
import { AgentThoughtStream } from './AgentThoughtStream'
import { AgentTriggerPanel } from './AgentTriggerPanel'
import { SubAgentTree } from './SubAgentTree'
import { AgentEmailSection } from './AgentEmailSection'
import { ToolExecutionLog } from './ToolExecutionLog'
import { AgentTodosTab } from './todos/AgentTodosTab'
import { useDesignerAssistantPanel } from './designer/DesignerAssistantPanelContext'
import type { DesignerPageContext } from '../../../facades/designer/types'

type Tab =
  | 'edit'
  | 'activity'
  | 'sub-agents'
  | 'tools'
  | 'messages'
  | 'documents'
  | 'email'
  | 'to-dos'

// To-dos sits first here so that on an owner's view — where Edit is prepended —
// it reads as the second tab, right beside the configuration it belongs to.
const FIRST_DETAIL_TAB: Tab = 'to-dos'

const DETAIL_TABS: ReadonlyArray<TabBarItem<Tab>> = [
  { label: 'To-dos', value: FIRST_DETAIL_TAB },
  { label: 'Activity', value: 'activity' },
  { label: 'Sub-Agents', value: 'sub-agents' },
  { label: 'Built-in tools', value: 'tools' },
  { label: 'Messages', value: 'messages' },
  { label: 'Documents', value: 'documents' },
  { label: 'Email', value: 'email' },
]

/**
 * The sections a Nessie-managed (global / system) agent actually has.
 *
 * This is a structural fact about the agent record, not a preference: the
 * server's `isAgentAccessibleToActor` hard-codes `systemManaged: false`, so
 * status, activity, sub-agents, messages, to-dos, documents, the mailbox and
 * the cloud browser all 404 on one — mounting them made "you cannot edit this"
 * read as "this is broken". And a global agent's activity genuinely must stay
 * closed: it is an organisation-wide singleton working inside every member's
 * private DM with it.
 *
 * What remains is what resolves from the entitled agent list alone: its
 * configuration (rendered as the ordinary designer form, disabled) and its
 * resolved tools. Stated once, here, rather than as `systemManaged &&` checks
 * scattered across the call sites.
 */
const SYSTEM_AGENT_TABS: ReadonlySet<Tab> = new Set<Tab>(['edit', 'tools'])

const pageContextForTab: Record<Tab, DesignerPageContext> = {
  edit: {
    actions: ['edit the agent configuration'],
    description: 'Configure this agent’s identity, model, instructions, and run limits.',
    sectionId: 'edit',
    title: 'Edit agent',
  },
  activity: {
    actions: [],
    description: 'Every conversation this agent is in that you can see — open one or start another — then its current run, triggers, recent tool calls, and thought stream.',
    sectionId: 'activity',
    title: 'Activity',
  },
  'sub-agents': {
    actions: [],
    description: 'Review and navigate this agent’s delegated sub-agents.',
    sectionId: 'sub-agents',
    title: 'Sub-Agents',
  },
  tools: {
    actions: ['enable or disable tools, then save the changes'],
    description: 'Review this agent’s available tools and change its tool access.',
    title: 'Built-in tools',
  },
  messages: {
    actions: [],
    description: 'Review messages this agent has sent or received.',
    sectionId: 'messages',
    title: 'Messages',
  },
  documents: {
    actions: ['review and edit the agent’s documents and manage its document space'],
    description: 'Review the versioned documents this agent keeps and shares with its viewers.',
    sectionId: 'documents',
    title: 'Documents',
  },
  email: {
    actions: ['give the agent an email address and choose how much it may send on its own'],
    description:
      'This agent’s own mailbox: its address, how much it may send without a person, '
      + 'and the way into its correspondence.',
    sectionId: 'email',
    title: 'Email',
  },
  'to-dos': {
    actions: [],
    description: 'Review this agent’s reusable checklists and tracked to-dos.',
    sectionId: 'to-dos',
    title: 'To-dos',
  },
}

type AgentDetailTabsProps = {
  agent: AgentRecord
  // When provided, an "Edit" tab is prepended and selected first, so the agent
  // detail page leads with editing and keeps the read-only panels behind it.
  editSlot?: ReactNode
  onSelectAgent?: (agentId: string) => void
}

export const AgentDetailTabs = ({ agent, editSlot, onSelectAgent }: AgentDetailTabsProps) => {
  const { t } = useTranslation('agents')
  const assistantPanel = useDesignerAssistantPanel()
  const isSystemManaged = agent.systemManaged === true
  const tabs = useMemo(() => {
    const all: ReadonlyArray<TabBarItem<Tab>> = (editSlot ? ['edit' as Tab, ...DETAIL_TAB_VALUES] : DETAIL_TAB_VALUES)
      .map((value) => ({ label: t(`tabs.${value}`), value }))
    return isSystemManaged ? all.filter((item) => SYSTEM_AGENT_TABS.has(item.value)) : all
  }, [editSlot, isSystemManaged, t])
  // Land on the first tab actually rendered, so the selection and the leading
  // tab can never disagree when the tab order changes.
  const tabValues = useMemo(() => tabs.map((item) => item.value), [tabs])
  // `agentTab`, not `tab`: this strip also renders inside the agent quick-view
  // sheet over a conversation, whose own sections already own `?tab=`. It is
  // validated against the tabs actually rendered, so `?agentTab=edit` on a
  // non-owner's view reads as the first detail tab rather than a blank panel.
  const [activeTab, setActiveTab] = useTabParam(
    'agentTab',
    tabValues,
    tabs[0]?.value ?? FIRST_DETAIL_TAB,
  )
  // The operational reads are closed for a Nessie-managed agent (see
  // `SYSTEM_AGENT_TABS`), and their tabs are not rendered. Passing no id leaves
  // the queries idle rather than firing four requests that can only 404.
  const operationalAgentId = isSystemManaged ? undefined : agent.id
  const { data: status } = useAgentStatus(operationalAgentId)
  const { data: activity } = useAgentActivity(operationalAgentId)
  const { data: childAgents = [] } = useAgentChildren(operationalAgentId)
  const resetMessagePage = usePagedListReset('agentMessages-')
  const messageList = usePagedList<AgentMessage, AgentMessagePage>({
    enabled: Boolean(operationalAgentId),
    items: (page) => page.items,
    paramPrefix: 'agentMessages-',
    path: `/api/agents/${operationalAgentId ?? ''}/messages`,
    queryKey: agentKeys.messages(operationalAgentId ?? ''),
    scope: operationalAgentId,
  })

  const toolEntries = useMemo(() => {
    if (!activity) return []
    return activity.recentToolCalls.length > 0
      ? activity.recentToolCalls
      : activity.currentRun?.toolCalls ?? []
  }, [activity])

  const messages = messageList.items

  const handleTabChange = (tab: Tab) => {
    setActiveTab(tab)
  }

  useEffect(() => {
    assistantPanel?.setPageContext(pageContextForTab[activeTab])
  }, [activeTab, assistantPanel])

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex-shrink-0 border-b border-[color:var(--sep)] px-4 py-2">
            <TabBar
              ariaLabel={t('tabs.ariaLabel')}
              fullWidth
              items={tabs}
              onChange={handleTabChange}
              value={activeTab}
            />
          </div>

          {/* Kept mounted (hidden when inactive) so switching tabs never
              discards in-progress edits or the design-assistant conversation. */}
          {editSlot ? (
            <div className={activeTab === 'edit' ? 'min-h-0 flex-1' : 'hidden'}>
              {editSlot}
            </div>
          ) : null}

          <div
            className={
              activeTab === 'edit'
                ? 'hidden'
                : activeTab === 'documents'
                  ? 'min-h-0 flex-1'
                  : 'flex-1 overflow-y-auto px-[var(--page-gutter)] py-5'
            }
          >
        {activeTab === 'activity' && (
          <div className="grid gap-6">
            {/* Every conversation this agent is in that the viewer can see — the
                agent page's door into them. A section here rather than a ninth
                tab: one more tab collapsed the strip to a dropdown on a desktop
                with the designer panel open, and "what is this agent doing"
                is the question this tab already answers. */}
            <section className="admin-card p-4">
              <SectionLabel>{t('activity.conversations')}</SectionLabel>
              <div className="mt-3">
                <AgentConversationList agentId={agent.id} />
              </div>
            </section>
            <section className="admin-card p-4">
              <SectionLabel>{t('activity.current')}</SectionLabel>
              {status?.currentToolName || activity?.currentRun ? (
                <div className="mt-3 text-sm leading-6 text-[color:var(--tx2)]">
                  {status?.currentToolName
                    ? t('activity.runningTool', { name: agent.name, tool: status.currentToolName })
                    : t('activity.runActive', { runId: activity?.currentRun?.runId ?? agent.currentRunId ?? t('activity.pending') })}
                </div>
              ) : (
                <EmptyState>{t('activity.idle')}</EmptyState>
              )}
            </section>
            <AgentTriggerPanel agent={agent} />
            <AgentRunFailuresPanel agentId={agent.id} />
            <ToolExecutionLog entries={toolEntries} />
            <AgentThoughtStream />
          </div>
        )}

        {activeTab === 'sub-agents' && (
          <SubAgentTree
            onSelect={onSelectAgent ?? (() => undefined)}
            selectedAgentId={agent.id}
            subAgents={childAgents}
          />
        )}

        {activeTab === 'tools' && (
          <div className="grid gap-6">
            {/* `browserEnabled` is the server projection of the explicit
                browser_open grant. The browser record stays a closed
                operational read without that capability, so do not mount a
                panel whose expected 404 would look like a service failure. */}
            <AgentAvailableTools agent={agent} />
            {isSystemManaged || agent.browserEnabled !== true ? null : <AgentBrowserPanel agent={agent} />}
          </div>
        )}

        {activeTab === 'to-dos' && <AgentTodosTab agent={agent} />}

            {activeTab === 'messages' && (
          <div className="grid gap-4">
            <QueryState
              errorLabel={t('messages.pageUnavailable')}
              loadingLabel={t('messages.loading')}
              query={messageList.query}
            >
              {() => <AgentMessagePreview messages={messages} />}
            </QueryState>
            {messageList.query.isError ? (
              <button
                className="admin-button admin-button-secondary w-fit"
                onClick={resetMessagePage}
                type="button"
              >
                {t('messages.restartNewest')}
              </button>
            ) : null}
            <PaginationFooter
              canNext={messageList.canNext}
              canPrevious={messageList.canPrevious}
              className="pt-4"
              hideWhenSinglePage
              label={messageList.query.isPending
                ? t('messages.loading')
                : messages.length === 0
                  ? t('messages.noneVisible')
                  : t('messages.visibleCount', { count: messages.length })}
              onPageChange={messageList.onPageChange}
              onPageSizeChange={messageList.onPageSizeChange}
              page={messageList.page}
              pageCount={messageList.pageCount}
              pageSize={messageList.pageSize}
            />
          </div>
            )}
            {activeTab === 'documents' && <AgentDocumentsTab agent={agent} />}
            {activeTab === 'email' && (
              <AgentEmailSection agentId={agent.id} canManage={Boolean(editSlot)} />
            )}
          </div>
      </div>
    </div>
  )
}
