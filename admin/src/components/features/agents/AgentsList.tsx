import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { PageFooter } from '../../shared/PageBody'

import { useEffect, useState } from 'react'

import { useTranslation } from 'react-i18next'
import { useAgentList } from '../../../facades/agents/hooks'
import { useDeleteAgent } from '../../../facades/agents/mutations'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import type { AgentRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTabParam } from '../../../navigation/useTabParam'
import { TabBar } from '../../primitives/TabBar'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { AgentsTable } from './AgentsTable'
import { AGENT_LIST_TABS } from './agents-list-tabs'
import { loadAgentsListState, saveAgentsListState } from './agents-list-state'

export const AgentsList = () => {
  const { t } = useTranslation('agents')
  const { t: shellT } = useTranslation('shell')
  const { t: commonT } = useTranslation('common')
  const navigate = useOpenRoute()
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
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteAgent = useDeleteAgent()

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
          href: '/admin/agent-store',
          id: 'agent-store',
          kind: 'link',
          label: shellT('adminNav.adminNavigation.items.agentStore'),
          priority: 80,
        }, {
          href: '/admin/automations',
          id: 'automations',
          kind: 'link',
          label: shellT('adminNav.adminNavigation.items.automations'),
          priority: 70,
        }, {
          href: '/admin/site-agents',
          id: 'site-agents',
          kind: 'link',
          label: shellT('adminNav.adminNavigation.items.siteAgents'),
          priority: 60,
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
              setDeleteError(null)
              setPendingDelete(agent)
            }}
            onOpen={(agentId) => void navigate(`/admin/agents/${agentId}?tab=settings`)}
            token={token}
          />
        </div>
      </div>

      <ConfirmDialog
        cancelLabel={commonT('cancel')}
        body={
          <div className="grid gap-2">
            <p>
              {pendingDelete
                ? t('list.deleteBody', { name: pendingDelete.name })
                : ''}
            </p>
            {deleteError ? (
              <p className="text-[color:var(--danger-text)]" role="alert">{deleteError}</p>
            ) : null}
          </div>
        }
        confirmLabel={t('list.deleteAgent')}
        destructive
        onCancel={() => {
          setPendingDelete(null)
          setDeleteError(null)
        }}
        onConfirm={() => {
          if (!pendingDelete) return
          void (async () => {
            try {
              await deleteAgent.mutateAsync(pendingDelete.id)
              setPendingDelete(null)
            } catch (error) {
              // The server is the authority; its refusal belongs on the dialog
              // rather than in a rejected promise nobody sees.
              setDeleteError(
                formErrorMessage(error, t('list.deleteFailed')),
              )
            }
          })()
        }}
        open={pendingDelete !== null}
        pending={deleteAgent.isPending}
        title={pendingDelete
          ? t('list.deleteTitleNamed', { name: pendingDelete.name })
          : t('list.deleteTitle')}
      />

      {/* Always visible: an empty or single-page scope keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      <PageFooter><PaginationFooter {...list} /></PageFooter>
    </div>
  )
}
