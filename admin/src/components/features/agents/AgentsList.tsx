import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { PageFooter } from '../../shared/PageBody'

import { useState } from 'react'

import { useTranslation } from 'react-i18next'
import { useAgentsList } from './useAgentsList'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import type { AgentRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { TabBar } from '../../primitives/TabBar'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { AgentDeleteDialog } from './AgentDeleteDialog'
import { AgentsTable } from './AgentsTable'
import { AgentsHomeTabs } from './AgentsHomeTabs'
import { AGENT_LIST_TABS } from './agents-list-tabs'

export const AgentsList = () => {
  const { t } = useTranslation('agents')
  const navigate = useOpenRoute()
  const { t: workflow } = useTranslation('workflows')
  const { token } = useAuthSession()
  const { list, scope, setActiveTab, tabCopy } = useAgentsList()
  const isPending = list.query.isPending
  // Agents → Admin is the owning surface for deleting an agent (Rule zero: it
  // is where a person already stands when the question arises). The row draws
  // the control only for an agent they may edit; this owns the confirmation and
  // the failure message.
  const [pendingDelete, setPendingDelete] = useState<AgentRecord | null>(null)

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
