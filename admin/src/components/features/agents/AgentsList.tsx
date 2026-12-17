import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { PageFooter } from '../../shared/PageBody'

import { useEffect, useState } from 'react'

import { useTranslation } from 'react-i18next'
import { useAgentList } from '../../../facades/agents/hooks'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import type { AgentRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTabParam } from '../../../navigation/useTabParam'
import { TabBar } from '../../primitives/TabBar'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { AgentDeleteDialog } from './AgentDeleteDialog'
import { AgentsTable } from './AgentsTable'
import { AgentsHomeTabs } from './AgentsHomeTabs'
import { AGENT_LIST_TABS } from './agents-list-tabs'
import { loadAgentsListState, saveAgentsListState } from './agents-list-state'

export const AgentsList = () => {
  const { t } = useTranslation('agents')
  const navigate = useOpenRoute()
  const { t: workflow } = useTranslation('workflows')
  const { token } = useAuthSession()
  const [initialState] = useState(loadAgentsListState)
  // `scope` in the URL, seeded from the session ledger: a pasted
  // `/admin/agents?scope=mine` opens on Mine, and arriving with no param
  // restores the tab this reader left on (docs/navigation/overview.md §1, "Tab hosts").
  const [activeTab, setActiveTab] = useTabParam(
    'scope',
    AGENT_LIST_TABS,
    initialState.activeTab,
    { clears: ['cursor', 'direction', 'page', 'trail'] },
  )
  const scope = activeTab
  const list = useAgentList(scope)
  const isPending = list.query.isPending
  // Agents → Admin is the owning surface for deleting an agent (Rule zero: it
  // is where a person already stands when the question arises). The row draws
  // the control only for an agent they may edit; this owns the confirmation and
  // the failure message.
  const [pendingDelete, setPendingDelete] = useState<AgentRecord | null>(null)

  useEffect(() => {
    saveAgentsListState({ activeTab, pageByTab: initialState.pageByTab, pageSize: list.pageSize })
  }, [activeTab, initialState.pageByTab, list.pageSize])
  const tabCopy = (tab: typeof activeTab) => ({
    description: t(`list.tabs.${tab}.description`), empty: t(`list.tabs.${tab}.empty`),
    label: t(`list.tabs.${tab}.label`),
  })

  const scroll = useScrollMemory(`agents:list:${scope}`)

  return (
    <div className="settings-page agents-admin-home flex h-full flex-col">
      <ScreenHeader
        actions={[{
          id: 'workflows', label: workflow('workflows'), priority: 80,
          onSelect: () => void navigate('/admin/automations/workflows/designer?schema=2'),
        }, {
          icon: 'plus',
          id: 'new-agent',
          label: t('list.newAgent'),
          onSelect: () => void navigate('/admin/agents/new'),
          primary: true,
          priority: 100,
        }]}
        title={t('list.title')}
      />
      <AgentsHomeTabs />

      <div
        className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <div className="settings-panel-content flex flex-col gap-4">
          <p className="text-sm text-[color:var(--tx3)]" data-testid="agents-tab-note">
            {tabCopy(scope).description}
          </p>
          <TabBar
            ariaLabel={t('list.tabs.ariaLabel')}
            items={AGENT_LIST_TABS.map((tab) => ({ label: tabCopy(tab).label, value: tab }))}
            onChange={setActiveTab}
            role="radiogroup"
            touchTarget
            value={scope}
          />
          <AgentsTable
            agents={list.items}
            emptyMessage={tabCopy(scope).empty}
            isLoading={isPending}
            onDelete={(agent) => {
              setPendingDelete(agent)
            }}
            onOpen={(agentId) => void navigate(`/admin/agents/${agentId}`)}
            token={token}
          />
        </div>
      </div>

      <AgentDeleteDialog key={pendingDelete?.id ?? 'none'} agent={pendingDelete}
        onClose={() => setPendingDelete(null)} />

      {/* Always visible: an empty or single-page scope keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      <PageFooter><PaginationFooter {...list} /></PageFooter>
    </div>
  )
}
