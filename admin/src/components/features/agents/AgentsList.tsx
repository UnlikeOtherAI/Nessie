import { PageFooter } from '../../shared/PageBody'

import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAgentList, useStartAgentConversation } from '../../../facades/agents/hooks'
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
import { useToasts } from '../../../providers/ToastProvider'
import { AGENT_STORE_PATH } from '../agent-store/agent-store-view'
import { AgentsTable } from './AgentsTable'
import { AGENT_LIST_TABS } from './agents-list-tabs'
import { loadAgentsListState, saveAgentsListState } from './agents-list-state'
import { conversationPath } from './conversations/AgentConversationList'
import { privateAgentHomeChannelId } from './PrivateAgentHomeLink'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

export const AgentsList = () => {
  const { t } = useTranslation('agents')
  const { t: commonT } = useTranslation('common')
  const { t: storeT } = useTranslation('agentStore')
  const { t: triggersT } = useTranslation('triggers')
  const { t: shellT } = useTranslation('shell')
  const navigate = useNavigate()
  const { token } = useAuthSession()
  const [initialState] = useState(loadAgentsListState)
  // `scope` in the URL, seeded from the session ledger: a pasted
  // `/admin/agents?scope=mine` opens on Mine, and arriving with no param
  // restores the tab this reader left on (docs/navigation/overview.md §1, "Tab hosts").
  const [activeTab, setActiveTab] = useTabParam(
    'scope',
    AGENT_LIST_TABS,
    initialState.activeTab,
  )
  const list = useAgentList(activeTab)
  const isPending = list.query.isPending
  // Agents → Admin is the owning surface for deleting an agent (Rule zero: it
  // is where a person already stands when the question arises). The row draws
  // the control only for an agent they may edit; this owns the confirmation and
  // the failure message.
  const [pendingDelete, setPendingDelete] = useState<AgentRecord | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteAgent = useDeleteAgent()
  const startConversation = useStartAgentConversation()
  const { pushToast } = useToasts()

  useEffect(() => {
    saveAgentsListState({ activeTab, pageByTab: initialState.pageByTab, pageSize: list.pageSize })
  }, [activeTab, initialState.pageByTab, list.pageSize])
  const tabCopy = (tab: typeof activeTab) => ({
    description: t(`list.tabs.${tab}.description`), empty: t(`list.tabs.${tab}.empty`),
    label: t(`list.tabs.${tab}.label`),
  })

  // A private agent lives in its owner's one conversation; any other is met
  // in a fresh conversation, or the empty one the person already has.
  const openConversation = (agent: AgentRecord) => {
    const home = privateAgentHomeChannelId(agent)
    if (home) {
      void navigate(`/channels/${home}`)
      return
    }
    startConversation.mutate({ agentId: agent.id }, {
      onError: (error) => pushToast({
          body: formErrorMessage(error, t('list.conversationFailed')),
          title: t('list.conversationFailedTitle'),
      }),
      onSuccess: (result) => void navigate(conversationPath(result.conversation)),
    })
  }

  const scroll = useScrollMemory(`agents:list:${activeTab}`)

  return (
    <div className="settings-page agents-admin-home flex h-full flex-col">
      {/* The Agents root is a Tab host: the scope strip is the header's own
          tabs slot and the scope description its subtitle, so the section
          has one header rather than a hero plus the route's own bar. */}
      <ScreenHeader
        actions={[{
          icon: 'plus',
          id: 'new-agent',
          label: t('list.newAgent'),
          onSelect: () => void navigate('/admin/agents/new'),
          primary: true,
          priority: 100,
        }]}
        subtitleContent={
          <p className="text-sm text-[color:var(--tx3)]" data-testid="agents-tab-note">
            {tabCopy(activeTab).description}
          </p>
        }
        tabs={
          <TabBar
            ariaLabel={t('list.tabs.ariaLabel')}
            items={AGENT_LIST_TABS.map((tab) => ({
              label: tabCopy(tab).label,
              value: tab,
            }))}
            onChange={setActiveTab}
            value={activeTab}
          />
        }
        title={t('list.title')}
      />

      <div
        className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)]"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <div className="settings-panel-content">
          <AgentsTable
            agents={list.items}
            emptyMessage={tabCopy(activeTab).empty}
            isLoading={isPending}
            onDelete={(agent) => {
              setDeleteError(null)
              setPendingDelete(agent)
            }}
            onMessage={openConversation}
            onOpen={(agentId) => void navigate(`/admin/agents/${agentId}`)}
            token={token}
          />
          <div className="mt-8 grid gap-7">
            <SettingsGroup
              description={shellT('adminNav.adminNavigation.agentsHome.storeDescription')}
              title={storeT('store.title')}
            >
              <SettingsRow title={storeT('store.search')}>
              <Link className="admin-button admin-button-secondary" to={AGENT_STORE_PATH}>
                {storeT('store.browse')}
              </Link>
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup
              description={shellT('adminNav.adminNavigation.agentsHome.automationsDescription')}
              title={triggersT('automations.title')}
            >
              <SettingsRow title={triggersT('automations.tabs.triggers')}>
              <Link className="admin-button admin-button-secondary" to="/admin/automations">
                {commonT('open')}
              </Link>
              </SettingsRow>
            </SettingsGroup>
          </div>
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
