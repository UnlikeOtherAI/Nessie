import { Suspense, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useManagedRunSources } from '../../../../facades/triggers/managed-run-sources'
import { useAgentModelFunding } from '../../../../facades/agents/model-funding'
import { useAgentDocuments } from '../../../../facades/agents/queries'
import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import type { AgentRecord } from '../../../../lib/api-client'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { Skeleton } from '../../../primitives/Skeleton'
import { PageBody } from '../../../shared/PageBody'
import { useCanEditAgent } from '../agent-edit-authority'
import { HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, useHelpRail } from '../../../shared/HelpRail'
import { DesignerAssistantPanelProvider } from '../designer/DesignerAssistantPanelContext'
import { AgentAboutTab } from './AgentAboutTab'
import { AgentPageHeader } from './AgentPageHeader'
import { AgentPageBand, AgentPageIntro } from './AgentPageIntro'

const AgentAdvancedSurfaceBar = lazyDoorway(() =>
  import('./AgentAdvancedTab').then((m) => m.AgentAdvancedSurfaceBar))

const AgentDocumentsTab = lazyDoorway(() => import('../AgentDocumentsTab').then((m) => m.AgentDocumentsTab))
const ManagedRunSourceSection = lazyDoorway(() =>
  import('../ManagedRunSourceLink').then((m) => m.ManagedRunSourceSection))
const AgentScheduleTab = lazyDoorway(() => import('../AgentScheduleTab').then((m) => m.AgentScheduleTab))
const AgentLearningPane = lazyDoorway(() => import('../AgentLearningPane').then((m) => m.AgentLearningPane))
const DesignerChat = lazyDoorway(() => import('../designer/DesignerChat').then((m) => m.DesignerChat))
const AgentAccessTab = lazyDoorway(() => import('./AgentAccessTab').then((m) => m.AgentAccessTab))
const AgentAdvancedTab = lazyDoorway(() => import('./AgentAdvancedTab').then((m) => m.AgentAdvancedTab))
const AgentSkillsTab = lazyDoorway(() => import('./AgentSkillsTab').then((m) => m.AgentSkillsTab))
const AgentActivityTab = lazyDoorway(() => import('./AgentActivityTab').then((m) => m.AgentActivityTab))
const AgentSubAgentsTab = lazyDoorway(() => import('./AgentSubAgentsTab').then((m) => m.AgentSubAgentsTab))
const AgentTodosTab = lazyDoorway(() => import('../todos/AgentTodosTab').then((m) => m.AgentTodosTab))

const tabFallback = <PageBody><Skeleton variant="detail" /></PageBody>
const AGENT_TAB_OWNED_PARAMS = ['memoryScope'] as const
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

export type AgentPageReadyProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  coreDocuments?: readonly AgentCoreDocument[]
  documents?: ReturnType<typeof useAgentDocuments>
  funding?: NonNullable<ReturnType<typeof useAgentModelFunding>['data']>
  onBack: () => void
  onDeleted?: () => void
  instructionsReadable: boolean
}

/**
 * Unrelated tabs remain usable when core reads fail. Instruction writes stay
 * fenced until the published pair arrives; the availability key then mounts
 * the form from those exact values without creating an unsaved edit.
 */
export function useAgentPage({ agent, builtIn, canEdit, coreDocuments, documents, funding,
  instructionsReadable }: AgentPageReadyProps) {
  const { t } = useTranslation('agentPage')
  const managed = useManagedRunSources(agent.id, builtIn)
  const managedSources = managed.isSuccess && !managed.isFetching ? managed.data : []
  const hasManagedSources = managedSources.length > 0
  const tabs = useMemo(() => agentPageTabs(agent, hasManagedSources), [agent, hasManagedSources])
  // `?tab=` names a tab of the strip or a surface Advanced opens; anything else reads as About.
  const views = useMemo(() => agentPageViews(agent, hasManagedSources), [agent, hasManagedSources])
  const [view, selectView] = useTabParam('tab', views, 'about', { clears: AGENT_TAB_OWNED_PARAMS })
  const modelOnly = builtIn || !canEdit
  const core = documents?.data?.core
  const form = useAgentConfigForm({ agent, coreDocuments, modelOnly, funding, instructionsReadable,
    pendingFiles: core?.state === 'draft_pending' ? core.files : undefined })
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
  const manages = canEdit && !builtIn
  const canAsk = manages && instructionsReadable && documents?.data?.core?.state !== 'draft_pending'
    && view !== 'skills' && view !== 'memories'
  return { t, managedSources, tabs, view, selectView, form, assistant, canAsk }
}

const AgentPageReady = (props: AgentPageReadyProps) => {
  const { agent, builtIn, canEdit, documents, onBack, onDeleted } = props
  const { t, managedSources, tabs, view, selectView, form, assistant, canAsk } = useAgentPage(props)
  const help = useHelpRail('agent-detail')
  const [, selectAssistant] = useTabParam('assistant', ['help', 'chat', 'page'] as const, 'page')
  const { t: agentsT } = useTranslation('agents')

  const body = (() => {
    switch (view) {
      case 'skills':
        return <AgentSkillsTab agentId={agent.id} agentName={agent.name} />
      case 'todos':
        return <AgentTodosTab agent={agent} />
      case 'sub-agents':
        return <AgentSubAgentsTab agentId={agent.id} jobOnly={agent.systemSlug === 'delivery-manager'} />
      case 'schedule':
        return builtIn ? <PageBody><ManagedRunSourceSection sources={managedSources} /></PageBody>
          : <AgentScheduleTab agent={agent} />
      case 'advanced':
        return (
          <AgentAdvancedTab agent={agent} builtIn={builtIn} canEdit={canEdit}
            onDeleted={onDeleted} surfaces={agentAdvancedSurfaces(agent)} />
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
    <HelpRailLayout open={help.open} wide={help.wide}
      onOpen={() => { selectAssistant('page'); help.setOpen(true) }} onClose={() => help.setOpen(false)}
      rail={<HelpRail id="agent-detail-help" onClose={() => help.setOpen(false)}
        assistant={canAsk ? {
          label: agentsT('designer.assistant'),
          content: <Suspense fallback={<Skeleton className="p-4" variant="feed" />}>
            <DesignerChat
              continuingInChat={assistant.continuingInChat}
              error={assistant.chat.error}
              input={assistant.chat.input}
              messages={assistant.chat.messages}
              onContinueInChat={assistant.onContinueInChat}
              onInputChange={assistant.chat.setInput}
              onSend={(message) => void assistant.chat.send(message)}
              onStop={assistant.chat.stop}
              pageContext={agentPageAssistantContext(view, t)}
              status={assistant.chat.status}
              streaming={assistant.chat.streaming}
              thinking={assistant.chat.thinking}
            />
          </Suspense>,
        } : undefined}>
        <HelpRailSection title={t('assistant.helpTitle')}>{t('assistant.helpBody')}</HelpRailSection>
        <HelpRailGuideLink href="https://nessie.works/docs/agents#agent-page" />
      </HelpRail>}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AgentPageHeader
          agent={agent}
          avatarContext={{
            name: form.state.name,
            role: form.state.role.trim() || 'assistant',
            systemPrompt: props.instructionsReadable ? form.state.systemPrompt : '',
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
          <Suspense fallback={null}>
            <AgentAdvancedSurfaceBar onBack={() => selectView('advanced')} surface={view} />
          </Suspense>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col" data-testid={`agent-tab-${view}`}>
          <Suspense fallback={tabFallback}>{body}</Suspense>
        </div>
        {/* The agent's own fields save as they change; nothing on this page holds unsaved work. */}
      </div>
    </HelpRailLayout>
  )
}

export function useAgentPageAccess(agent: AgentRecord) {
  const canEdit = useCanEditAgent(agent)
  const builtIn = isBuiltInAgent(agent)
  // A built-in agent's document read is closed; its instructions come from
  // the record it ships with.
  const documents = useAgentDocuments(builtIn ? undefined : agent.id)
  const modelOnly = builtIn || !canEdit
  const funding = useAgentModelFunding(agent.id, agent.teamId ?? undefined, modelOnly)

  const instructionsReadable = builtIn || (!documents.isError && !documents.isPending
    && !documents.isPlaceholderData && documents.data?.space?.canRead !== false
    && Boolean(documents.data?.coreDocuments))

  return { canEdit, builtIn, documents, modelOnly, funding, instructionsReadable }
}

/**
 * One agent: About · Skills · To-dos · Sub-agents · Triggers · Advanced
 * (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3). Whoever manages the
 * agent edits it in place, with the Design Assistant beside the configuration tabs;
 * anybody else reads the same tabs with nothing to change and the way to a
 * copy of their own; a built-in agent shows only the tabs that work for it.
 */
export const AgentPage = ({ agent, onBack, onDeleted }: {
  agent: AgentRecord
  onBack: () => void
  onDeleted?: () => void
}) => {
  const { canEdit, builtIn, documents, modelOnly, funding, instructionsReadable } = useAgentPageAccess(agent)
  if (modelOnly && funding.isPending) {
    return <div className="flex h-full min-h-0 flex-col">
      <AgentPageHeader agent={agent} builtIn={builtIn} canEdit={canEdit} onBack={onBack} />
      <AgentPageIntro agent={agent} builtIn={builtIn} canEdit={canEdit} />
      <PageBody><Skeleton variant="detail" /></PageBody>
    </div>
  }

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
        onDeleted={onDeleted}
      />
    </DesignerAssistantPanelProvider>
  )
}
