import { PageFooter, Section } from '../../shared/PageBody'

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAgentList } from '../../../facades/agents/hooks'
import { useDeleteAgent } from '../../../facades/agents/mutations'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import type { AgentRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTabParam } from '../../../navigation/useTabParam'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScopeSelect } from '../../shared/ScopeSelect'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { useToasts } from '../../../providers/ToastProvider'
import { AgentsTable } from './AgentsTable'
import { AGENT_LIST_TABS } from './agents-list-tabs'
import { loadAgentsListState, saveAgentsListState } from './agents-list-state'
import { useAgentDmDoorway } from '../../../facades/channels/dm-navigation'
import { privateAgentHomeChannelId } from './PrivateAgentHomeLink'
import { useAdminContentFrame } from '../../shared/AdminContentFrame'

const SCOPE_TABS = ['mine', 'shared'] as const

export const AgentsList = () => {
  const { SectionLinks } = useAdminContentFrame()
  const { t } = useTranslation('agents')
  const { t: commonT } = useTranslation('common')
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
  // Built-in agents are not a scope to switch to: they are listed under
  // whichever scope is showing. An old `?scope=built-in` lands on Mine.
  const scope = activeTab === 'built-in' ? 'mine' : activeTab
  const list = useAgentList(scope)
  const builtIn = useAgentList('built-in')
  const isPending = list.query.isPending
  // Agents → Admin is the owning surface for deleting an agent (Rule zero: it
  // is where a person already stands when the question arises). The row draws
  // the control only for an agent they may edit; this owns the confirmation and
  // the failure message.
  const [pendingDelete, setPendingDelete] = useState<AgentRecord | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteAgent = useDeleteAgent()
  const conversationDoorway = useAgentDmDoorway()
  const { pushToast } = useToasts()

  useEffect(() => {
    saveAgentsListState({ activeTab, pageByTab: initialState.pageByTab, pageSize: list.pageSize })
  }, [activeTab, initialState.pageByTab, list.pageSize])
  const tabCopy = (tab: typeof activeTab) => ({
    description: t(`list.tabs.${tab}.description`), empty: t(`list.tabs.${tab}.empty`),
    label: t(`list.tabs.${tab}.label`),
  })

  // The human doorway opens the canonical per-person DM. Named conversation
  // threads start from that home, through its existing New conversation door.
  const openConversation = (agent: AgentRecord) => {
    const home = privateAgentHomeChannelId(agent)
    if (home) {
      void navigate(`/channels/${home}`)
      return
    }
    conversationDoorway.open(agent.id, (error) => pushToast({
      body: formErrorMessage(error, t('list.conversationFailed')),
      title: t('list.conversationFailedTitle'),
    }))
  }

  const scroll = useScrollMemory(`agents:list:${scope}`)

  return (
    <div className="settings-page agents-admin-home flex h-full flex-col">
      {/* Whose agents are listed is a scope, chosen in the same labelled
          dropdown every Admin page uses for its audience; the scope's
          description is the header's subtitle. */}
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
            {tabCopy(scope).description}
          </p>
        }
        tabs={
          <div className="admin-screen-navigation admin-screen-navigation-scope">
            <ScopeSelect
              label={shellT('adminNav.adminNavigation.scopeLabel')}
              onChange={setActiveTab}
              options={SCOPE_TABS.map((tab) => ({ label: tabCopy(tab).label, value: tab }))}
              value={scope}
            />
          </div>
        }
        title={t('list.title')}
      />

      <div
        className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <div className="settings-panel-content">
          <AgentsTable
            agents={list.items}
            emptyMessage={tabCopy(scope).empty}
            isLoading={isPending}
            onDelete={(agent) => {
              setDeleteError(null)
              setPendingDelete(agent)
            }}
            onMessage={openConversation}
            onOpen={(agentId) => void navigate(`/admin/agents/${agentId}`)}
            token={token}
          />
          {builtIn.items.length > 0 ? (
            <div className="mt-8" data-testid="agents-built-in">
              <Section description={t('list.builtInNote')} title={tabCopy('built-in').label}>
                <AgentsTable
                  agents={builtIn.items}
                  emptyMessage={tabCopy('built-in').empty}
                  isLoading={false}
                  onDelete={() => undefined}
                  onMessage={openConversation}
                  onOpen={(agentId) => void navigate(`/admin/agents/${agentId}`)}
                  token={token}
                />
              </Section>
            </div>
          ) : null}
          <div className="mt-8">
            <SectionLinks pathname="/admin/agents" />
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
