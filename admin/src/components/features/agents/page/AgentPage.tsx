import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentModelFunding } from '../../../../facades/agents/model-funding'
import { useAgentDocuments } from '../../../../facades/agents/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Skeleton } from '../../../primitives/Skeleton'
import { TabBar } from '../../../primitives/TabBar'
import { PageBody } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { useCanEditAgent } from '../agent-edit-authority'
import { AgentTriggerPanel } from '../AgentTriggerPanel'
import { AgentLearningPane } from '../AgentLearningPane'
import { DesignerAssistantDock } from '../designer/DesignerAssistantDock'
import { DesignerAssistantPanelProvider } from '../designer/DesignerAssistantPanelContext'
import { DesignerChat } from '../designer/DesignerChat'
import { AgentAboutTab } from './AgentAboutTab'
import { AgentAccessTab } from './AgentAccessTab'
import { AgentSkillsTab } from './AgentSkillsTab'
import { AgentActivityTab } from './AgentActivityTab'
import { AgentInstructionsTab } from './AgentInstructionsTab'
import { AgentPageHeader } from './AgentPageHeader'

import { AgentSettingsTab } from './AgentSettingsTab'
import { AgentSubAgentsTab } from './AgentSubAgentsTab'
import { AgentTodosTab } from '../todos/AgentTodosTab'
import {
  agentPageAssistantContext,
  agentPageTabItems,
  agentPageTabs,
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
}

/**
 * The page once the agent's core documents are known. The form's reducer
 * starts from them exactly once, so it mounts only after they have arrived —
 * starting it from the record and patching it later would count the published
 * instructions as an unsaved edit.
 */
const AgentPageReady = ({ agent, builtIn, canEdit, coreDocuments, documents, funding, onBack }: ReadyProps) => {
  const { t } = useTranslation('agentPage')
  const tabs = useMemo(() => agentPageTabs(agent), [agent])
  const [tab, selectTab] = useTabParam('tab', tabs, 'about')
  const modelOnly = builtIn || !canEdit
  const form = useAgentConfigForm({ agent, coreDocuments, modelOnly, funding })
  // Leaving the Instructions tab, or the page, seals the version this sitting wrote into.
  const sealInstructions = useRef(form.edit.sealInstructions)
  sealInstructions.current = form.edit.sealInstructions
  useEffect(() => () => sealInstructions.current(), [tab])
  const assistant = useAgentDesignAssistant({
    agentId: agent.id,
    form,
    pageContext: agentPageAssistantContext(tab, t),
    showTab: selectTab,
  })
  const [dockOpen, setDockOpen] = useState(tab !== 'skills')
  const manages = canEdit && !builtIn

  const body = (() => {
    switch (tab) {
      case 'instructions':
        return (
          <AgentInstructionsTab
            agent={agent}
            builtIn={builtIn}
            canEdit={canEdit}
            {...(documents ? { documents } : {})}
            form={form}
          />
        )
      case 'access':
        return <AgentAccessTab agent={agent} builtIn={builtIn} canEdit={canEdit} />
      case 'memories':
        return <AgentLearningPane agentId={agent.id} />
      case 'skills':
        return <AgentSkillsTab agentId={agent.id} agentName={agent.name} />
      case 'todos':
        return <AgentTodosTab agent={agent} />
      case 'sub-agents':
        return <AgentSubAgentsTab agentId={agent.id} jobOnly={agent.systemSlug === 'delivery-manager'} />
      case 'schedule':
        return <PageBody><AgentTriggerPanel agent={agent} /></PageBody>
      case 'activity':
        return <AgentActivityTab agent={agent} />
      case 'settings':
        return <AgentSettingsTab agent={agent} builtIn={builtIn} canEdit={canEdit} form={form} />
      default:
        return (
          <AgentAboutTab agent={agent} builtIn={builtIn} canEdit={canEdit} form={form} onSelectTab={selectTab} />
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
            systemPrompt: form.state.systemPrompt,
          }}
          builtIn={builtIn}
          canEdit={canEdit}
          focused={tab === 'skills'}
          onBack={onBack}
          tabs={
            <TabBar
              ariaLabel={t('tabs.ariaLabel')}
              items={agentPageTabItems(tabs, t)}
              onChange={selectTab}
              value={tab}
            />
          }
        />
        <div className="flex min-h-0 flex-1 flex-col" data-testid={`agent-tab-${tab}`}>{body}</div>
        {/* The agent's own fields save as they change; nothing on this page holds unsaved work. */}
      </div>
      {manages && tab !== 'skills' && tab !== 'memories' ? (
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
            pageContext={agentPageAssistantContext(tab, t)}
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
 * One agent: About · Instructions · Memories · Skills · Access · Schedule · Activity · Settings
 * (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3). Whoever manages the
 * agent edits it in place, with the Design Assistant beside the configuration tabs;
 * anybody else reads the same tabs with nothing to change and the way to a
 * copy of their own; a built-in agent shows only the tabs that work for it.
 */
export const AgentPage = ({ agent, onBack }: { agent: AgentRecord; onBack: () => void }) => {
  const { t } = useTranslation('agentPage')
  const { t: common } = useTranslation('common')
  const canEdit = useCanEditAgent(agent)
  const builtIn = isBuiltInAgent(agent)
  // A built-in agent's document read is closed; its instructions come from
  // the record it ships with.
  const documents = useAgentDocuments(builtIn ? undefined : agent.id)
  const modelOnly = builtIn || !canEdit
  const funding = useAgentModelFunding(agent.id, agent.teamId ?? undefined, modelOnly)

  if (!builtIn && documents.isError) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <AgentPageHeader agent={agent} builtIn={builtIn} canEdit={canEdit} onBack={onBack} />
        <PageBody>
          <QueryState errorLabel={t('instructions.loadError')} loadingLabel={common('loading')} query={documents}>
            {() => null}
          </QueryState>
        </PageBody>
      </div>
    )
  }

  if ((!builtIn && (documents.isPending || documents.isPlaceholderData)) || (modelOnly && funding.isPending)) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <AgentPageHeader agent={agent} builtIn={builtIn} canEdit={canEdit} onBack={onBack} />
        <PageBody><Skeleton variant="detail" /></PageBody>
      </div>
    )
  }

  return (
    <DesignerAssistantPanelProvider>
      <AgentPageReady
        agent={agent}
        builtIn={builtIn}
        canEdit={canEdit}
        funding={funding.data}
        {...(documents.data?.coreDocuments ? { coreDocuments: documents.data.coreDocuments } : {})}
        {...(builtIn ? {} : { documents })}
        key={agent.id}
        onBack={onBack}
      />
    </DesignerAssistantPanelProvider>
  )
}
