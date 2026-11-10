import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentModelFunding } from '../../../../facades/agents/model-funding'
import { useAgentDocuments } from '../../../../facades/agents/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { Skeleton } from '../../../primitives/Skeleton'
import { PageBody } from '../../../shared/PageBody'
import { useCanEditAgent } from '../agent-edit-authority'
import { AgentDocumentsTab } from '../AgentDocumentsTab'
import { AgentTriggerPanel } from '../AgentTriggerPanel'
import { AgentLearningPane } from '../AgentLearningPane'
import { DesignerAssistantDock } from '../designer/DesignerAssistantDock'
import { DesignerAssistantPanelProvider } from '../designer/DesignerAssistantPanelContext'
import { DesignerChat } from '../designer/DesignerChat'
import { AgentAboutTab } from './AgentAboutTab'
import { AgentAccessTab } from './AgentAccessTab'
import { AgentAdvancedSurfaceBar, AgentAdvancedTab } from './AgentAdvancedTab'
import { AgentSkillsTab } from './AgentSkillsTab'
import { AgentActivityTab } from './AgentActivityTab'
import { AgentPageHeader } from './AgentPageHeader'
import { AgentPageBand, AgentPageIntro } from './AgentPageIntro'
import { AgentSubAgentsTab } from './AgentSubAgentsTab'
import { AgentTodosTab } from '../todos/AgentTodosTab'
import {
  agentAdvancedSurfaces,
  agentPageAssistantContext,
  agentPageTabItems,
  agentPageTabOf,
  agentPageTabs,
  agentPageViews,
  isAdvancedSurface,
  isBuiltInAgent,
} from './agent-page-tabs'
import { useAgentConfigForm, type AgentCoreDocument } from './useAgentConfigForm'
import { useAgentDesignAssistant } from './useAgentDesignAssistant'

type ReadyProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  coreDocuments?: readonly AgentCoreDocument[]
  documents?: ReturnType<typeof useAgentDocuments>
  funding?: NonNullable<ReturnType<typeof useAgentModelFunding>['data']>
  onBack: () => void
  instructionsReadable: boolean
}

/**
 * Unrelated tabs remain usable when core reads fail. Instruction writes stay
 * fenced until the published pair arrives; the availability key then mounts
 * the form from those exact values without creating an unsaved edit.
 */
const AgentPageReady = ({ agent, builtIn, canEdit, coreDocuments, documents, funding, onBack,
  instructionsReadable }: ReadyProps) => {
  const { t } = useTranslation('agentPage')
  const tabs = useMemo(() => agentPageTabs(agent), [agent])
  // `?tab=` names a tab of the strip or a surface Advanced opens; anything else reads as About.
  const views = useMemo(() => agentPageViews(agent), [agent])
  const [view, selectView] = useTabParam('tab', views, 'about')
  const modelOnly = builtIn || !canEdit
  const form = useAgentConfigForm({ agent, coreDocuments, modelOnly, funding, instructionsReadable })
  // Leaving About, where the instructions are, or the page, seals the version this sitting wrote into.
  const sealInstructions = useRef(form.edit.sealInstructions)
  sealInstructions.current = form.edit.sealInstructions
  useEffect(() => () => sealInstructions.current(), [view])
  const assistant = useAgentDesignAssistant({
    agentId: agent.id,
    form,
    pageContext: agentPageAssistantContext(view, t),
    showTab: selectView,
  })
  const [dockOpen, setDockOpen] = useState(view !== 'skills')
  const manages = canEdit && !builtIn

  const body = (() => {
    switch (view) {
      case 'skills':
        return <AgentSkillsTab agentId={agent.id} agentName={agent.name} />
      case 'todos':
        return <AgentTodosTab agent={agent} />
      case 'sub-agents':
        return <AgentSubAgentsTab agentId={agent.id} jobOnly={agent.systemSlug === 'delivery-manager'} />
      case 'schedule':
        return <PageBody><AgentTriggerPanel agent={agent} /></PageBody>
      case 'advanced':
        return (
          <AgentAdvancedTab agent={agent} builtIn={builtIn} canEdit={canEdit}
            surfaces={agentAdvancedSurfaces(agent)} />
        )
      case 'documents':
        // The workspace scrolls inside itself, so it takes the height that is left.
        return (
          <AgentPageBand className="py-4" fill>
            <div
              className="min-h-0 flex-1 overflow-hidden rounded-[var(--radius-md)] border border-[color:var(--sep)]"
              data-testid="agent-documents-frame"
            >
              <AgentDocumentsTab agent={agent} />
            </div>
          </AgentPageBand>
        )
      case 'memories':
        return <AgentLearningPane agentId={agent.id} />
      case 'access':
        return <AgentAccessTab agent={agent} builtIn={builtIn} canEdit={canEdit} />
      case 'activity':
        return <AgentActivityTab agent={agent} />
      default:
        return (
          <AgentAboutTab
            agent={agent}
            builtIn={builtIn}
            canEdit={canEdit}
            {...(documents ? { documents } : {})}
            form={form}
            onSelectView={selectView}
          />
        )
    }
  })()

  return (
    <div className="flex h-full min-w-0 flex-col lg:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AgentPageHeader
          agent={agent}
          avatarContext={{
            name: form.state.name,
            role: form.state.role.trim() || 'assistant',
            systemPrompt: instructionsReadable ? form.state.systemPrompt : '',
          }}
          builtIn={builtIn}
          canEdit={canEdit}
          onBack={onBack}
        />
        <AgentPageIntro
          agent={agent}
          builtIn={builtIn}
          canEdit={canEdit}
          tabs={
            <TabBar
              ariaLabel={t('tabs.ariaLabel')}
              // Six short tabs stay a strip on a phone, scrolling sideways, as a computer's page does.
              collapse="never"
              items={agentPageTabItems(tabs, t)}
              onChange={selectView}
              value={agentPageTabOf(view)}
            />
          }
        />
        {isAdvancedSurface(view) ? (
          <AgentAdvancedSurfaceBar onBack={() => selectView('advanced')} surface={view} />
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col" data-testid={`agent-tab-${view}`}>{body}</div>
        {/* The agent's own fields save as they change; nothing on this page holds unsaved work. */}
      </div>
      {manages && instructionsReadable && view !== 'skills' && view !== 'memories' ? (
        <DesignerAssistantDock onOpen={() => setDockOpen(true)} open={dockOpen}>
          <DesignerChat
            continuingInChat={assistant.continuingInChat}
            error={assistant.chat.error}
            input={assistant.chat.input}
            messages={assistant.chat.messages}
            onClose={() => setDockOpen(false)}
            onContinueInChat={assistant.onContinueInChat}
            onInputChange={assistant.chat.setInput}
            onSend={(message) => void assistant.chat.send(message)}
            onStop={assistant.chat.stop}
            pageContext={agentPageAssistantContext(view, t)}
            status={assistant.chat.status}
            streaming={assistant.chat.streaming}
            thinking={assistant.chat.thinking}
          />
        </DesignerAssistantDock>
      ) : null}
    </div>
  )
}

/**
 * One agent: About · Skills · To-dos · Sub-agents · Schedule · Advanced
 * (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3). Whoever manages the
 * agent edits it in place, with the Design Assistant beside the configuration tabs;
 * anybody else reads the same tabs with nothing to change and the way to a
 * copy of their own; a built-in agent shows only the tabs that work for it.
 */
export const AgentPage = ({ agent, onBack }: { agent: AgentRecord; onBack: () => void }) => {
  const canEdit = useCanEditAgent(agent)
  const builtIn = isBuiltInAgent(agent)
  // A built-in agent's document read is closed; its instructions come from
  // the record it ships with.
  const documents = useAgentDocuments(builtIn ? undefined : agent.id)
  const modelOnly = builtIn || !canEdit
  const funding = useAgentModelFunding(agent.id, agent.teamId ?? undefined, modelOnly)

  if (modelOnly && funding.isPending) {
    return <div className="flex h-full min-h-0 flex-col">
      <AgentPageHeader agent={agent} builtIn={builtIn} canEdit={canEdit} onBack={onBack} />
      <AgentPageIntro agent={agent} builtIn={builtIn} canEdit={canEdit} />
      <PageBody><Skeleton variant="detail" /></PageBody>
    </div>
  }

  const instructionsReadable = builtIn || (!documents.isError && !documents.isPending
    && !documents.isPlaceholderData && Boolean(documents.data?.coreDocuments))

  return (
    <DesignerAssistantPanelProvider>
      <AgentPageReady
        agent={agent}
        builtIn={builtIn}
        canEdit={canEdit}
        funding={funding.data}
        instructionsReadable={instructionsReadable}
        {...(instructionsReadable && documents.data?.coreDocuments
          ? { coreDocuments: documents.data.coreDocuments } : {})}
        {...(builtIn ? {} : { documents })}
        key={`${agent.id}:${instructionsReadable ? 'ready' : 'unavailable'}`}
        onBack={onBack}
      />
    </DesignerAssistantPanelProvider>
  )
}
