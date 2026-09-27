import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../facades/forms/form-errors'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AgentAvatarQuickEdit } from '../components/features/agents/AgentAvatarQuickEdit'
import { AgentAvatarDraftPanel } from '../components/features/agents/AgentAvatarDraftPanel'
import {
  AGENT_DESIGNER_SECTION_VALUES,
  AgentDesignerForm,
} from '../components/features/agents/designer/AgentDesignerForm'
import {
  AgentCreationModeTabs,
  CREATION_MODE_VALUES,
} from '../components/features/agents/designer/AgentCreationModeTabs'
import { DesignerChat } from '../components/features/agents/designer/DesignerChat'
import { useDesignerAssistantPanel } from '../components/features/agents/designer/DesignerAssistantPanelContext'
import {
  isFormMutatingDesignerTool,
  revealDesignerToolCall,
} from '../components/features/agents/designer/reveal-control'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  buildRunLimits,
  readAgentRunLimits,
  runLimitsToForm,
} from '../facades/designer/run-limits'
import {
  findModelOption,
  modelOptionSource,
} from '../components/features/agents/designer/model-options'
import { saveBlockedReason } from '../components/features/agents/designer/save-readiness'
import { QueryState } from '../components/shared/QueryState'
import { useAgentDesigner } from '../components/features/agents/designer/useAgentDesigner'
import type { AgentFormState } from '../facades/designer/types'
import {
  useAgentModelOptions,
  useAgentDocuments,
  useAgents,
  useCreateAgent,
  useUpdateAgent,
} from '../facades/agents/hooks'
import { useDesignerChat } from '../facades/designer/hooks'
import { useContinueDesignInChat } from '../facades/designer/agent-designer-identity'
import { buildToolPolicy, useDesignerToolCatalog } from '../facades/designer/tool-catalog'
import type { AgentRecord } from '../lib/api-client'
import { useTabParam } from '../navigation/useTabParam'
import { SectionLabel } from '../components/primitives/SectionLabel'
import { useIsOwner } from '../facades/auth/hooks'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'

export const AgentDesignerPage = () => {
  const { t } = useTranslation('agents')
  const { agentId } = useParams<{ agentId?: string }>()
  const agentsQuery = useAgents()
  const agents = agentsQuery.data ?? []
  const editingAgent = agentId ? agents.find((a) => a.id === agentId) : undefined
  const isEditMode = Boolean(agentId)
  const coreDocumentsQuery = useAgentDocuments(editingAgent?.id)

  // The reducer inside the designer initialises once, so wait for the agent
  // record before mounting it in edit mode (deep links load agents async) and
  // remount whenever the target agent changes.
  if (isEditMode && !editingAgent) {
    return (
      <QueryState
        className="flex h-full items-center justify-center"
        emptyLabel={t('detail.notFound')}
        errorLabel={t('detail.loadFailed')}
        isEmpty
        loadingLabel={t('detail.loading')}
        query={agentsQuery}
      >
        {() => null}
      </QueryState>
    )
  }
  if (isEditMode && coreDocumentsQuery.isPending) {
    return (
      <QueryState
        className="flex h-full items-center justify-center"
        errorLabel={t('designer.instructionsLoadFailed')}
        loadingLabel={t('designer.loadingInstructions')}
        query={coreDocumentsQuery}
      >
        {() => null}
      </QueryState>
    )
  }

  return (
    <AgentDesignerContent
      agents={agents}
      editingAgent={editingAgent}
      coreDocuments={coreDocumentsQuery.data?.coreDocuments}
      key={agentId ?? 'new'}
    />
  )
}

type AgentDesignerContentProps = {
  agents: AgentRecord[]
  editingAgent?: AgentRecord
  coreDocuments?: { markdown: string; role: 'identity' | 'working_rules'; versionId: string; versionNumber: number; pageId: string }[]
  // `embedded` renders the editor as a panel (no page header, an inline Save
  // bar, no navigation on save) so it can live as the Edit tab inside the agent
  // detail page. `onDone` fires after a successful embedded save.
  embedded?: boolean
  /**
   * A note rendered at the top of the form column, inside the ordinary layout.
   * A global agent uses it to say why its controls are inert.
   */
  leadIn?: ReactNode
  onDone?: () => void
  /**
   * Render the whole designer as a reader sees it: every control disabled and
   * no save affordance at all — not a disabled one, because there is nothing to
   * save. A Nessie-managed agent takes this path so it renders the *same*
   * surface as every other agent rather than a second, bespoke one.
   */
  readOnly?: boolean
}

export const AgentDesignerContent = ({
  agents,
  editingAgent,
  coreDocuments,
  embedded = false,
  leadIn,
  onDone,
  readOnly = false,
}: AgentDesignerContentProps) => {
  const { t } = useTranslation('agents')
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = usePhoneNavigation()
  const [searchParams] = useSearchParams()
  const isOwner = useIsOwner()
  const parentId = searchParams.get('parentId') ?? undefined
  const requestedVisibility = !editingAgent && searchParams.get('visibility') === 'private'
    ? 'private'
    : !editingAgent && searchParams.get('visibility') === 'team'
      ? 'team'
      : undefined
  const parentAgent = parentId ? agents.find((a) => a.id === parentId) : undefined
  const isEditMode = Boolean(editingAgent)
  const showCreationModes = !isEditMode && !embedded && !readOnly
  const [creationMode, setCreationMode] = useTabParam(
    'designerMode',
    CREATION_MODE_VALUES,
    'create',
  )
  const [designerSection, setDesignerSection] = useTabParam(
    'designerSection',
    isEditMode
      ? AGENT_DESIGNER_SECTION_VALUES.slice(0, -1)
      : AGENT_DESIGNER_SECTION_VALUES,
    'basics',
  )
  const assistantPanel = useDesignerAssistantPanel()
  const assistantCanEditForm = !assistantPanel || assistantPanel.pageContext.sectionId === 'edit'
  const handleAssistantToolCall = useCallback((name: string, args: Record<string, unknown>) => {
    if (!assistantPanel) return false
    if (assistantPanel.actionHandler(name, args)) return true
    // A hidden form must never change while the person is inspecting a
    // different tab. The active page either owns a known action or the model
    // explains that no control is available there.
    return !assistantCanEditForm && isFormMutatingDesignerTool(name)
  }, [assistantCanEditForm, assistantPanel])
  const handleAssistantToolCallStart = useCallback((name: string) => {
    if (!assistantCanEditForm && isFormMutatingDesignerTool(name)) return true
    revealDesignerToolCall(name)
    return false
  }, [assistantCanEditForm])

  const toolCatalog = useDesignerToolCatalog(isOwner)
  const modelOptionsQuery = useAgentModelOptions(editingAgent?.id)
  const modelOptions = modelOptionsQuery.data ?? []
  // Native consent names an existing person-owned agent. A new agent starts on
  // an ordinary model, then its Model section becomes the exact local doorway.
  const selectableModelOptions = isEditMode
    ? modelOptions
    : modelOptions.filter((option) => modelOptionSource(option) !== 'local')

  const initialState = useMemo<Partial<AgentFormState> | undefined>(() => {
    if (!editingAgent) {
      return requestedVisibility ? { visibility: requestedVisibility } : undefined
    }
    return {
      effort: editingAgent.effort ?? 'medium',
      name: editingAgent.name,
      role: editingAgent.role,
      provider: editingAgent.provider ?? '',
      model: editingAgent.model ?? '',
      // Which of the person's linked accounts this agent already spends, so an
      // edit that never touches the model cannot re-point it at another one.
      modelSubscriptionId: editingAgent.modelSubscriptionId ?? '',
      localInferenceHostId: '',
      localManifestDigest: '',
      runLimits: runLimitsToForm(readAgentRunLimits(editingAgent)),
      speakingStyle: coreDocuments?.find((document) => document.role === 'working_rules')?.markdown
        ?? editingAgent.speakingStyle ?? '',
      systemPrompt: coreDocuments?.find((document) => document.role === 'identity')?.markdown
        ?? editingAgent.systemPrompt ?? '',
      todosEnabled: editingAgent.todosEnabled,
      tools: editingAgent.toolPolicy ?? {},
      visibility: editingAgent.visibility ?? 'team',
      voiceName: editingAgent.voiceName ?? '',
    }
  }, [coreDocuments, editingAgent, requestedVisibility])

  const { actions, clearDraft, markSaved, state } = useAgentDesigner(
    initialState, selectableModelOptions, editingAgent?.id, toolCatalog.options,
  )
  const [avatarAttachmentId, setAvatarAttachmentId] = useState<string | undefined>()
  const [localBindingId, setLocalBindingId] = useState<string | null>(
    editingAgent?.provider === 'local/ollama' ? editingAgent.localInferenceBindingId ?? null : null,
  )

  // A new agent cannot be saved without a model, and the Design Assistant may
  // never be asked to pick one. Lead with the catalogue's first Ledger entry —
  // Ledger returns it provider-ordered, newest model of each provider first —
  // and never touch a selection that already exists, which is also why edit
  // mode (always seeded from the stored agent) is out.
  //
  // Deliberately NOT the picker's first row: that one is the person's own
  // subscription, and a default nobody chose must not put an agent's spend on
  // somebody's personal plan. A deployment whose Ledger catalogue is empty
  // falls back to whatever there is, because an unsaveable form helps less.
  const { setModelSelection } = actions
  const { setVisibility } = actions
  const leadingModelOption = selectableModelOptions.find(
    (option) => modelOptionSource(option) === 'ledger',
  ) ?? selectableModelOptions[0]
  useEffect(() => {
    if (isEditMode || state.model || state.provider || !leadingModelOption) return
    setModelSelection(leadingModelOption)
  }, [isEditMode, leadingModelOption, setModelSelection, state.model, state.provider])

  // An explicit doorway choice wins over a restored draft once on arrival.
  useEffect(() => {
    if (requestedVisibility) setVisibility(requestedVisibility)
  }, [requestedVisibility, setVisibility])
  const chat = useDesignerChat(state, actions, selectableModelOptions, {
    onToolCall: handleAssistantToolCall,
    onToolCallStart: handleAssistantToolCallStart,
    pageContext: assistantPanel?.pageContext,
  })
  // The sidebar's doorway into the full conversation. The draft goes over as a
  // server-authored briefing (the `agent_handoff` mechanism), and the person
  // lands in their own private Agent Designer DM.
  const continueInChat = useContinueDesignInChat()
  const handleContinueInChat = useCallback(() => {
    continueInChat.mutate(
      {
        ...(editingAgent?.id ? { editingAgentId: editingAgent.id } : {}),
        formState: state,
      },
      {
        onSuccess: (result) => void navigate(`/channels/${result.channelId}`),
      },
    )
  }, [continueInChat, editingAgent?.id, navigate, state])
  const createAgent = useCreateAgent()
  const updateAgent = useUpdateAgent()

  const isSaving = createAgent.isPending || updateAgent.isPending
  const selectedModel = findModelOption(
    selectableModelOptions,
    state.model,
    state.provider,
    state.modelSubscriptionId,
    state.localInferenceHostId,
    state.localManifestDigest,
  )
  const localSelection = selectedModel?.source === 'local'
  const canSave = Boolean(
    state.name.trim() && selectedModel && (!localSelection || localBindingId) && !isSaving,
  )
  const ordinarySaveBlocker = saveBlockedReason({
    action: isEditMode ? 'save' : 'create',
    hasModel: Boolean(selectedModel),
    hasName: Boolean(state.name.trim()),
  }, t)
  const saveBlocker = localSelection && !localBindingId
    ? t('designer.approveLocalModel')
    : ordinarySaveBlocker
  const modelOptionsError = modelOptionsQuery.isError
    ? formErrorMessage(modelOptionsQuery.error, t('designer.modelsLoadFailed'))
    : undefined

  const returnTo = useMemo(() => {
    const state = location.state
    if (
      state &&
      typeof state === 'object' &&
      'returnTo' in state &&
      typeof state.returnTo === 'string'
    ) {
      return state.returnTo
    }
    return null
  }, [location.state])

  // The shared smart Back: an explicit return address wins, else a real
  // previous entry is popped, else the list replaces the cold deep link.
  const handleBack = () => {
    if (navigation) {
      navigation.back({ returnTo, fallback: '/admin/agents' })
      return
    }
    void navigate(returnTo ?? '/admin/agents', { replace: true })
  }

  const handleSave = async () => {
    if (!state.name.trim() || !selectedModel) return

    const toolPolicy = buildToolPolicy(toolCatalog.options, state.tools)
    // All fields blank sends an explicit `null`, which clears any stored limits.
    const runLimits = buildRunLimits(state.runLimits)

    if (isEditMode && editingAgent) {
      await updateAgent.mutateAsync({
        agentId: editingAgent.id,
        effort: state.effort,
        name: state.name.trim(),
        role: state.role.trim() || 'assistant',
        runLimits,
        // Explicit `null` on both: an emptied field is a decision, and
        // `undefined` would carry the stored value forward instead.
        speakingStyle: state.speakingStyle.trim() || null,
        voiceName: state.voiceName || null,
        // An empty core field is an intentional replacement, never an omitted
        // legacy-column carry-forward.
        systemPrompt: state.systemPrompt,
        todosEnabled: state.todosEnabled,
        ...(localSelection
          ? { localInferenceBindingId: localBindingId ?? undefined }
          : { provider: state.provider || undefined, model: state.model || undefined }),
        // Explicit, because (provider, model) cannot say WHICH linked account
        // a personal-subscription model belongs to. `null` on a Ledger model
        // takes the agent off whatever plan it was on.
        modelSubscriptionId: localSelection ? undefined : selectedModel.modelSubscriptionId ?? null,
        toolPolicy,
      })
    } else {
      await createAgent.mutateAsync({
        avatarAttachmentId,
        effort: state.effort,
        name: state.name.trim(),
        role: state.role.trim() || 'assistant',
        runLimits: runLimits ?? undefined,
        speakingStyle: state.speakingStyle.trim() || null,
        voiceName: state.voiceName || null,
        systemPrompt: state.systemPrompt.trim() || undefined,
        todosEnabled: state.todosEnabled,
        provider: state.provider || undefined,
        model: state.model || undefined,
        modelSubscriptionId: selectedModel.modelSubscriptionId ?? null,
        toolPolicy: Object.keys(toolPolicy).length > 0 ? toolPolicy : undefined,
        parentAgentId: parentId,
        visibility: state.visibility,
      })
    }

    // Saved: the form is no longer unsent, so its draft goes.
    //
    // An edit settles ON what was sent, because that IS the stored agent now.
    // Clearing back to the record read at mount repainted the form with the
    // values the save had just replaced — a successful save that read as a
    // rejected one. A create empties its `new` draft instead: the next
    // new-agent form starts blank, not holding the agent just created.
    if (isEditMode && editingAgent) markSaved(state)
    else clearDraft()

    if (embedded) {
      onDone?.()
      return
    }
    void navigate('/admin/agents')
  }
  // A read-only view offers no save at all. A *disabled* Save would promise
  // that something here could be saved once some condition is met, and nothing
  // ever will be: the agent's configuration ships with the deployment.
  const headerActions: PageHeaderAction[] = [
    {
      id: 'cancel',
      label: readOnly ? t('designer.back') : t('designer.cancel'),
      onSelect: handleBack,
      priority: 60,
    },
    ...(readOnly
      ? []
      : [{
        disabled: !canSave,
        id: 'save-agent',
        label: isSaving
          ? (isEditMode ? t('designer.saving') : t('designer.creating'))
          : (isEditMode ? t('designer.saveChanges') : t('designer.createAgent')),
        onSelect: () => void handleSave(),
        primary: true,
        priority: 100,
        ...(saveBlocker ? { title: saveBlocker } : {}),
      } satisfies PageHeaderAction]),
  ]

  return (
    <div className="flex h-full flex-col">
      {embedded ? (
        readOnly ? null : (
          <div className="flex flex-shrink-0 items-center justify-end gap-3 border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-2.5">
            <button
              className="admin-button admin-button-primary"
              disabled={!canSave}
              onClick={() => void handleSave()}
              title={saveBlocker ?? undefined}
              type="button"
            >
              {isSaving ? t('designer.saving') : t('designer.saveChanges')}
            </button>
          </div>
        )
      ) : (
        // A Flow that returns to an explicit address the registry cannot
        // know (the list it was opened from), so it owns its Back on every
        // layout rather than deferring to the shared doorway.
        <ScreenHeader
          actions={headerActions}
          backLabel={t('designer.back')}
          flowOwnsBack
          onBack={handleBack}
          title={isEditMode ? t('designer.editTitle') : t('designer.createTitle')}
        />
      )}

      {/* The disabled save button is in the header, so its reason sits directly
          under it — a tooltip would leave the dead button unexplained. */}
      {saveBlocker && !isSaving && !readOnly ? (
        <div
          className={[
            'flex-shrink-0 border-b border-[color:var(--sep)] bg-[color:var(--overlay-weak)]',
            'px-[var(--page-gutter)] py-2 text-xs text-[color:var(--tx2)]',
          ].join(' ')}
        >
          {saveBlocker}
        </div>
      ) : null}

      {showCreationModes ? (
        <AgentCreationModeTabs onChange={setCreationMode} value={creationMode} />
      ) : null}

      {/* The standalone designer owns its panel. When embedded in agent detail,
          the same panel is portalled into the persistent right rail so it stays
          available as the person moves between the agent's tabs. */}
      <div
        className={showCreationModes
          ? 'min-h-0 flex-1'
          : 'flex min-h-0 flex-1 flex-col lg:flex-row'}
      >
        {/* Form panel */}
        <div
          aria-labelledby={showCreationModes ? 'agent-creation-mode-tab-configure' : undefined}
          className={showCreationModes
            ? 'h-full overflow-y-auto px-[var(--page-gutter)] py-5'
            : [
                'min-h-0 flex-1 overflow-y-auto border-b border-[color:var(--sep)]',
                'px-[var(--page-gutter)] py-5 lg:flex-[7] lg:border-b-0 lg:border-r',
              ].join(' ')}
          hidden={showCreationModes && creationMode !== 'configure'}
          id={showCreationModes ? 'agent-creation-mode-tabpanel-configure' : undefined}
          role={showCreationModes ? 'tabpanel' : undefined}
        >
          <div className="grid gap-5">
            {editingAgent ? (
              <section className="admin-card flex items-center gap-4 p-4">
                <AgentAvatarQuickEdit
                  agent={editingAgent}
                  avatarContext={{
                    name: state.name,
                    role: state.role.trim() || 'assistant',
                    systemPrompt: state.systemPrompt,
                  }}
                  canEdit={isOwner && !readOnly}
                  size="xl"
                />
                <div className="min-w-0">
                  <SectionLabel>{t('designer.avatar.title')}</SectionLabel>
                  <p className="mt-1 text-sm text-[color:var(--tx3)]">
                    {readOnly
                      ? t('designer.avatar.readOnly')
                      : t('designer.avatar.help')}
                  </p>
                </div>
              </section>
            ) : (
              <AgentAvatarDraftPanel
                avatarAttachmentId={avatarAttachmentId}
                name={state.name}
                onAvatarAttachmentChange={setAvatarAttachmentId}
                role={state.role.trim() || 'assistant'}
              />
            )}
            <AgentDesignerForm
              actions={actions}
              agentId={editingAgent?.id}
              canManageExplicitTools={isOwner}
              canManageTodos={isOwner}
              leadIn={leadIn}
              modelOptions={selectableModelOptions}
              modelOptionsError={modelOptionsError}
              modelsLoading={modelOptionsQuery.isLoading}
              parentAgentName={parentAgent?.name}
              readOnly={readOnly}
              onLocalBindingChange={setLocalBindingId}
              onModelSelect={(option) => {
                actions.setModelSelection(option)
                setLocalBindingId(null)
              }}
              onSectionChange={setDesignerSection}
              section={designerSection}
              showTools={!isEditMode}
              state={state}
              toolGroups={toolCatalog.groups}
              toolsQuery={toolCatalog}
              visibilityReadOnly={isEditMode}
            />
          </div>
        </div>

        {/* No design assistant on a read-only view: it exists to fill in a form
            this reader cannot save. The detail page already withholds the
            drawer, so this only covers the standalone route. */}
        {readOnly
          ? null
          : assistantPanel?.panelOutlet
          ? createPortal(
              <DesignerChat
                continuingInChat={continueInChat.isPending}
                error={chat.error}
                messages={chat.messages}
                onClose={assistantPanel.closeDrawer}
                onContinueInChat={handleContinueInChat}
                onSend={chat.send}
                onStop={chat.stop}
                pageContext={assistantPanel.pageContext}
                status={chat.status}
                streaming={chat.streaming}
                thinking={chat.thinking}
              />,
              assistantPanel.panelOutlet,
            )
          : !assistantPanel ? (
              <div
                aria-labelledby={showCreationModes ? 'agent-creation-mode-tab-create' : undefined}
                className={showCreationModes
                  ? 'h-full min-h-0'
                  : 'h-[360px] min-h-[320px] lg:h-auto lg:flex-[3] lg:min-w-[280px]'}
                hidden={showCreationModes && creationMode !== 'create'}
                id={showCreationModes ? 'agent-creation-mode-tabpanel-create' : undefined}
                role={showCreationModes ? 'tabpanel' : undefined}
              >
                <DesignerChat
                  continuingInChat={continueInChat.isPending}
                  error={chat.error}
                  guidedCreation={showCreationModes}
                  messages={chat.messages}
                  onContinueInChat={handleContinueInChat}
                  onSend={chat.send}
                  onStop={chat.stop}
                  status={chat.status}
                  streaming={chat.streaming}
                  thinking={chat.thinking}
                />
              </div>
            ) : null}
      </div>
    </div>
  )
}
