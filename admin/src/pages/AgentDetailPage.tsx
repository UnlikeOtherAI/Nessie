import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AgentAvatarQuickEdit } from '../components/features/agents/AgentAvatarQuickEdit'
import { AgentDetailTabs } from '../components/features/agents/AgentDetailTabs'
import { AgentIdentityBlock } from '../components/features/agents/AgentIdentityBlock'
import { AgentOwnershipState } from '../components/features/agents/AgentOwnershipState'
import { PrivateAgentHomeLink } from '../components/features/agents/PrivateAgentHomeLink'
import { AgentDesignerContent } from './AgentDesignerPage'
import { useAgents } from '../facades/agents/hooks'
import { useCanEditAgent } from '../components/features/agents/agent-edit-authority'
import { Card } from '../components/shared/Card'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { SectionLabel } from '../components/primitives/SectionLabel'
import { DesignerAssistantPanelProvider } from '../components/features/agents/designer/DesignerAssistantPanelContext'
import { DesignerAssistantDock } from '../components/features/agents/designer/DesignerAssistantDock'
import { agentDisplayName } from '../components/features/agents/agent-display-name'

/**
 * Why the form below cannot be changed. It is a lead-in note inside the
 * ordinary form layout rather than a card that replaces the form: the reader
 * should see the same sections everyone else sees, and be told why they are
 * inert — not be handed a different screen about a different thing.
 */
const GlobalAgentNote = () => {
  const { t } = useTranslation('agents')
  return (
  <Card>
    <SectionLabel size="sm">{t('ownership.providedByNessie')}</SectionLabel>
    <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
      {t('detail.systemAgentNote')}
    </p>
  </Card>
  )
}

// The agent detail surface. Tapping an agents-list row lands here. For someone
// who may edit this agent it opens on an inline **Edit** tab (the full Agent
// Designer, embedded), with the Activity / Sub-Agents / Tools / Messages panels
// behind it; everybody else gets those read-only panels only. No floating
// drawer.
//
// "May edit" is the agent's ownership state, not the organization owner role
// this page used to ask for: the owner of a private or person-owned agent, any
// entitled member of a team-owned one, plus organization owners on team
// agents. See `agent-edit-authority.ts`.
export const AgentDetailPage = () => {
  const { t } = useTranslation('agents')
  const navigate = useNavigate()
  const { agentId } = useParams<{ agentId?: string }>()
  // `scope: 'all'` so a system/global agent (or a sub-agent) resolves too — the
  // same list the Agents page renders.
  const agentsQuery = useAgents({ scope: 'all' })
  const agents = agentsQuery.data ?? []
  const agent = agentId ? agents.find((candidate) => candidate.id === agentId) : undefined
  const canEdit = useCanEditAgent(agent)

  const backToList = () => void navigate('/admin/agents')

  // `/admin/agents/:id` is a real depth-2 route whose parent is Agents (the surface
  // registry, docs/navigation/overview.md §4.1), so the shared Back already returns to
  // the list — this page registers no owner of its own, which used to outrank
  // the Knowledge stages inside its Documents tab and leave the agent instead
  // of unwinding the open document. Wider layouts keep their own Back button
  // beside the title, which `ScreenHeader` renders from `onBack` because the
  // registry says this screen has a parent.

  if (!agent) {
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader backLabel={t('detail.backToAgents')} onBack={backToList} title={t('detail.title')} />
        <QueryState
          className="flex flex-1 items-center justify-center"
          emptyLabel={t('detail.notFound')}
          errorLabel={t('detail.loadFailed')}
          isEmpty
          loadingLabel={t('detail.loading')}
          query={agentsQuery}
        >
          {() => null}
        </QueryState>
      </div>
    )
  }

  return (
    <DesignerAssistantPanelProvider>
      <div className="flex h-full min-w-0 flex-col lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col">
          {/* The identity block the hero used to carry — status dot, status
              pill, role, home link, current tool — is the header's subtitle
              slot, and the avatar its leading slot. It is the one
              `AgentIdentityBlock` the drawer renders too, with its heading
              withheld because `ScreenHeader` owns the screen's single `h1`. */}
          <ScreenHeader
            backLabel={t('detail.backToAgents')}
            leading={<AgentAvatarQuickEdit agent={agent} canEdit={canEdit} />}
            onBack={backToList}
            subtitle={
              <AgentIdentityBlock
                agent={agent}
                avatar={false}
                canEditAvatar={canEdit}
                headingLevel="none"
              >
                <AgentOwnershipState agent={agent} />
                <PrivateAgentHomeLink
                  agent={agent}
                  className="mt-2 inline-flex text-sm text-[color:var(--lnk)] hover:underline"
                />
              </AgentIdentityBlock>
            }
            title={agentDisplayName(agent, t)}
          />

          {/* A Nessie-managed agent (the Personal Assistant, the Agent
              Designer) goes down this same path, with the designer disabled
              and no Save. It used to get a bespoke read-only card instead — a
              second implementation of a view that already existed, which is
              the defect Rule zero #4 names. Which sections it actually has is
              `AgentDetailTabs`' own structural rule, not a decision made
              here. */}
          <div className="min-h-0 flex-1 border-t border-[color:var(--sep)]">
            <AgentDetailTabs
              agent={agent}
              editSlot={
                canEdit || agent.systemManaged ? (
                  <AgentDesignerContent
                    agents={agents}
                    editingAgent={agent}
                    embedded
                    leadIn={agent.systemManaged ? <GlobalAgentNote /> : undefined}
                    readOnly={!canEdit}
                  />
                ) : undefined
              }
              key={agent.id}
              onSelectAgent={(nextAgentId) => void navigate(`/admin/agents/${nextAgentId}`)}
            />
          </div>
        </div>
        {canEdit ? <DesignerAssistantDock /> : null}
      </div>
    </DesignerAssistantPanelProvider>
  )
}
