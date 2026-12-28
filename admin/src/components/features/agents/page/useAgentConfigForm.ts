import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../../i18n/i18n'
import { useAgentAvailability, useAgentModelOptions, useCreateAgent } from '../../../../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useModelTierOffers } from '../../../../facades/inference-models/tiers'
import { buildToolPolicy, useDesignerToolCatalog } from '../../../../facades/designer/tool-catalog'
import type { AgentFormState, AgentVisibilityValue } from '../../../../facades/designer/types'
import type { z } from 'zod'
import type { AgentModelFundingSchema, PendingCoreFile } from '@nessie/schemas'
import type { AgentModelOption, AgentRecord } from '../../../../lib/api-client'
import {
  findModelOption, modelOptionKey, modelOptionSource, modelOptionUsesExecutor, requiresLocalContext,
  type ChosenModelOption,
} from '../designer/model-options'
import { fundingModelIdentity, modelFundingOptions } from '../designer/model-funding-options'
import { choosableModelOptions } from '../designer/model-picker-rows'
import { storedThinking, thinkingOf, thinkingView } from '../../model-tiers/thinking-options'
import {
  agentModelIdentity, keptLevelNotice, offerForTier, onlyAdminLevels, presetTier, tierOfOption, tierOptions,
} from '../../model-tiers/tier-options'
import { capabilityOptions } from '../setup/capability-options'
import { modelCatalogErrorWords } from './model-catalog-error'
import { createBlockedReason, draftNeedsToolCatalog } from '../designer/save-readiness'
import { useAgentDesignerBindings, useAgentDesignerState } from '../designer/useAgentDesigner'
import { useAgentAutosave } from './useAgentAutosave'

/** The two canonical documents the form edits as its instructions and manner. */
export type AgentCoreDocument = { markdown: string; role: 'identity' | 'working_rules' }

type AgentConfigFormInput = {
  /** The stored agent being edited; absent for a new one. */
  agent?: AgentRecord
  modelOnly?: boolean
  funding?: z.infer<typeof AgentModelFundingSchema>
  /** `AGENTS.md` and `personality.md` as published, when this reader may read them. */
  coreDocuments?: readonly AgentCoreDocument[]
  instructionsReadable?: boolean
  pendingFiles?: readonly PendingCoreFile[]
  /** The audience a new agent starts with, when the doorway already chose one. */
  initialVisibility?: AgentVisibilityValue
}

/**
 * One agent's configuration as a form: what the Instructions and Settings tabs
 * edit, and what the create flow fills in before Create.
 *
 * It is the designer's reducer (`useAgentDesigner`) with the page's decisions
 * around it — where the form starts from, which model a new agent leads with,
 * and what Create sends. An existing agent saves each field as it changes
 * (`useAgentAutosave`); tools are not among them — their writer is the Access
 * tab's, the only one that may reach the protected grants — nor are to-dos,
 * whose switch saves on its own. The Design Assistant writes into the same
 * reducer: on New agent that is the draft, on an existing agent a proposal.
 */
export const useAgentConfigForm = ({
  agent,
  modelOnly = false,
  funding,
  coreDocuments, pendingFiles,
  initialVisibility,
  instructionsReadable = true,
}: AgentConfigFormInput) => {
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const isEdit = Boolean(agent)
  // A new agent's tools are part of this form; an edit keeps the catalogue so
  // the assistant is told the policy the agent actually has.
  const toolCatalog = useDesignerToolCatalog(isOrganizationAdmin, false, agent?.agentKind !== 'personal_assistant')
  const initialState = useMemo<Partial<AgentFormState> | undefined>(() => {
    if (!agent) return initialVisibility ? { visibility: initialVisibility } : undefined
    // A tier is held as a pair of its own, so the form reads one shape whatever the agent runs on.
    const identity = modelOnly ? fundingModelIdentity(agent, funding) : agentModelIdentity(agent)
    return {
      effort: agent.effort ?? 'medium',
      contextStrategy: agent.systemManaged ? 'standard' : agent.contextStrategy ?? 'standard',
      // A built-in's private local choice names its computer and model build.
      localInferenceHostId: (modelOnly ? funding?.current?.localInferenceHostId : undefined) ?? '',
      localManifestDigest: (modelOnly ? funding?.current?.localManifestDigest : undefined) ?? '',
      model: identity.model,
      // Which linked account the agent already spends, so an edit that never
      // touches the model cannot re-point it at another one.
      modelSubscriptionId: (modelOnly ? funding?.current?.modelSubscriptionId : agent.modelSubscriptionId) ?? '',
      name: agent.name,
      provider: identity.provider,
      role: agent.role,
      speakingStyle: coreDocuments?.find((document) => document.role === 'working_rules')?.markdown
        ?? agent.speakingStyle ?? '',
      systemPrompt: coreDocuments?.find((document) => document.role === 'identity')?.markdown
        ?? agent.systemPrompt ?? '',
      thinking: thinkingOf(agent.thinking),
      todosEnabled: agent.todosEnabled,
      tools: agent.toolPolicy ?? {},
      visibility: agent.visibility ?? 'team',
      voiceName: agent.voiceName ?? '',
    }
  }, [agent, coreDocuments, initialVisibility, modelOnly, funding])

  const designerState = useAgentDesignerState(initialState, agent?.id)
  const privateCreate = !agent && designerState.state.visibility === 'private'
  const modelOptionsQuery = useAgentModelOptions(agent?.id, { bindingId: agent?.localInferenceBindingId })
  // Owner-private sources arrive independently: Ledger failure or latency must
  // not block free creation. The ordinary catalogue still offers other keys.
  const privateModelsQuery = useAgentModelOptions(undefined, { enabled: privateCreate, privateCreate: true })
  // The organisation's models are its tiers: what this team is offered under
  // its residency, each a model and an effort the instance operator chose. The
  // agent's own tier stays listed when the operator has since taken it off.
  const { t: tiersT } = useTranslation('modelTiers')
  const offersQuery = useModelTierOffers(agent?.id)
  const offers = offersQuery.data?.tiers
  const storedTier = agent && !agent.provider ? agent.modelTier ?? null : null
  const tierChoices = useMemo(
    () => tierOptions(offers ?? [], tiersT, storedTier),
    [offers, storedTier, tiersT],
  )
  const allModelOptions = useMemo(() => {
    // Only a person's own models are named: every organisation-paid model is a tier.
    const own = (options: readonly AgentModelOption[] | undefined) =>
      (options ?? []).filter((option) => modelOptionSource(option) !== 'ledger')
    const ordinary = own(modelOptionsQuery.data)
    if (!privateCreate) return [...ordinary, ...tierChoices]
    const owned = own(privateModelsQuery.data)
    const keys = new Set(owned.map(modelOptionKey))
    return [...owned, ...ordinary.filter(option => !keys.has(modelOptionKey(option))), ...tierChoices]
  }, [modelOptionsQuery.data, privateCreate, privateModelsQuery.data, tierChoices])
  const teamAgent = !agent?.systemManaged && (agent?.visibility ?? designerState.state.visibility) === 'team'
  const modelOptions = useMemo<AgentModelOption[]>(() => {
    const choices = modelOnly ? modelFundingOptions(allModelOptions, agent, funding) : allModelOptions
    if (!teamAgent) return choices
    return choices.filter(option => {
      if (option.modelSubscriptionId || option.source === 'subscription'
        || option.source === 'personal_plan') return false
      if (option.localCliEngine) return !modelOnly && (option.teamCodex === true || option.ownCodex === true)
      return isEdit || !modelOptionUsesExecutor(option)
    })
  }, [allModelOptions, isEdit, modelOnly, agent, funding, teamAgent])
  // Lending your own plan to a team agent is a person's yes, so the assistant is never offered it.
  const choosableModels = useMemo(() => choosableModelOptions(modelOptions)
    .filter(option => !(teamAgent && option.ownCodex)), [modelOptions, teamAgent])
  // Simple setup's cards: the offered tiers, as the choices this person may actually make here.
  const capabilityChoices = useMemo(
    () => (modelOnly ? [] : capabilityOptions(offers ?? [], modelOptions)),
    [modelOnly, modelOptions, offers],
  )

  // The assistant writes into the same state, using only the picker's offer.
  const { actions, clearDraft, state } = useAgentDesignerBindings(
    designerState, choosableModels, toolCatalog.options,
  )

  const [avatarAttachmentId, setAvatarAttachmentId] = useState<string | undefined>()
  const [saveError, setSaveError] = useState<string | null>(null)
  /** The own plan its owner said the whole team may use, kept until Create. */
  const [lentModel, setLentModel] = useState<string | null>(null)

  // A new agent cannot be saved without a model, and the Design Assistant is
  // never asked to pick one. Lead with the organisation's default tier — never
  // the picker's first row, which is the person's own plan: a default nobody
  // chose must not spend somebody's personal subscription. Where the default
  // tier is not offered, or not open to this person, it is the nearest one
  // that is — and it waits for the tiers to arrive.
  const { setModelSelection, setVisibility, dispatch } = actions
  const preset = presetTier(offers ?? [])
  const leadingModel = choosableModels.find((option) => preset && tierOfOption(option) === preset)
  // Keep independent choices mounted while retrying a failed levels read.
  const tiersSettled = offersQuery.isFetched || !offersQuery.isLoading
  useEffect(() => {
    if (isEdit || state.model || state.provider || !leadingModel || !tiersSettled) return
    setModelSelection(leadingModel)
  }, [isEdit, leadingModel, setModelSelection, state.model, state.provider, tiersSettled])

  // An explicit doorway choice wins over a restored draft once, on arrival.
  useEffect(() => {
    if (initialVisibility) setVisibility(initialVisibility)
  }, [initialVisibility, setVisibility])

  // The Access tab saves an existing agent's tools on its own; the form only
  // mirrors the stored policy, so the assistant reasons about the real one.
  const storedTools = agent?.toolPolicy
  useEffect(() => {
    if (storedTools) dispatch({ toolState: storedTools, type: 'set_tool_selection' })
  }, [dispatch, storedTools])

  const createAgent = useCreateAgent()

  const selectedModel = findModelOption(
    modelOptions,
    state.model,
    state.provider,
    state.modelSubscriptionId,
    state.localInferenceHostId,
    state.localManifestDigest,
    agent?.localInferenceBindingId,
  )
  const localSelection = Boolean(selectedModel && modelOptionUsesExecutor(selectedModel))
  // A stored local choice whose saved proof no longer holds (the session it
  // was saved in ended, or it was saved in another team) is chosen again here.
  const availability = useAgentAvailability(agent?.id, isEdit && localSelection)
  // Re-enabling the team in UOA rotates its grant without changing the computer's model digest.
  const storedNeedsReselect = isEdit && localSelection && (availability.data?.reason === 'needs_reauthorization'
    || (selectedModel?.teamCodex || selectedModel?.ownCodex) && availability.data?.reason === 'policy_denied')
  // Chosen while the new agent was private, then shared: that choice was no yes to the whole team.
  const awaitsLending = !isEdit && teamAgent && selectedModel?.ownCodex === true
    && lentModel !== modelOptionKey(selectedModel)
  const localNeedsReselect = storedNeedsReselect || awaitsLending
  const waitingForTools = !isEdit && draftNeedsToolCatalog(toolCatalog, state.tools)
  // What Create still needs, said on its button.
  const blocker = waitingForTools
    ? i18n.t(toolCatalog.isError ? 'designer.tools.loadFailed' : 'designer.tools.loading', { ns: 'agents' })
    : state.provider === 'executor/chatgpt' && state.effort === 'none'
      ? i18n.t('config.personalEffortRequired', { ns: 'agentPage' })
      : requiresLocalContext(selectedModel) ? i18n.t('localInference.context.required', { ns: 'settingsConnections' })
      : createBlockedReason({
        hasModel: Boolean(selectedModel) && !awaitsLending,
        hasName: Boolean(state.name.trim()),
      }, (key) => i18n.t(key, { ns: 'agents' }))
  const autosave = useAgentAutosave({
    actions, agent, coreDocuments, pendingFiles, funding, localNeedsReselect, modelOnly, selectedModel,
    state, instructionsReadable,
  })
  // The ordinary catalogue cannot supply a new private agent's ChatGPT choice.
  // Its success says nothing about whether the owner's choices could be read.
  const catalogue = privateCreate ? privateModelsQuery : modelOptionsQuery
  const unreadCatalogue = catalogue.data === undefined
  const modelOptionsError = modelOnly && !funding ? i18n.t('funding.failed', { ns: 'settingsConnections' }) : undefined

  // The level the selection runs on here, which decides what Thinking offers.
  const selectedTier = tierOfOption(selectedModel)
  // A kept level runs on another one, and thinks as that one does.
  const thinkingLevel = selectedTier ? offerForTier(offers ?? [], selectedTier) : null

  const { edit } = autosave
  const onModelSelect = (option: ChosenModelOption) => {
    if (option.selectionDisabled) return
    setLentModel(option.ownPlanForTeam ? modelOptionKey(option) : null)
    // A Thinking the new level does not offer goes back to Standard in the same save.
    const tier = tierOfOption(option)
    const next = tier ? offerForTier(offers ?? [], tier) : null
    const unfit = next && thinkingView(next, state.thinking).fellBack
    edit.model(option, unfit ? 'standard' : undefined)
  }

  /** Creates the agent; resolves to it, or null when nothing was created. */
  const create = async (): Promise<AgentRecord | null> => {
    if (agent || blocker !== null || !selectedModel) return null
    setSaveError(null)
    try {
      const toolPolicy = buildToolPolicy(toolCatalog.options, state.tools)
      const lent = selectedModel.teamCodex || selectedModel.ownCodex
      if (localSelection && ((!privateCreate && !lent) || !selectedModel.localInferenceHostId
        || !selectedModel.localManifestDigest)) return null
      const modelSelection = localSelection ? {
        executorModelSelection: { hostId: selectedModel.localInferenceHostId!,
          modelName: selectedModel.model, manifestDigest: selectedModel.localManifestDigest!,
          ...(teamAgent && selectedModel.ownCodex ? { ownPlanForTeam: true as const } : {}) },
      } : selectedTier ? {
        modelTier: selectedTier,
        thinking: thinkingLevel ? storedThinking(thinkingView(thinkingLevel, state.thinking).value) : null,
      }
        : { model: state.model || undefined, modelSubscriptionId: selectedModel.modelSubscriptionId ?? null,
          provider: state.provider || undefined }
      const created = await createAgent.mutateAsync({
        avatarAttachmentId,
        effort: state.effort,
        contextStrategy: state.contextStrategy,
        ...modelSelection,
        name: state.name.trim(),
        role: state.role.trim() || 'assistant',
        speakingStyle: state.speakingStyle.trim() || null,
        systemPrompt: state.systemPrompt.trim() || undefined,
        todosEnabled: state.todosEnabled,
        toolPolicy: Object.keys(toolPolicy).length > 0 ? toolPolicy : undefined,
        visibility: state.visibility,
        voiceName: state.voiceName || null,
      })
      // The next New agent starts blank rather than holding this one.
      clearDraft()
      return created
    } catch (error) {
      setSaveError(formErrorMessage(error, i18n.t('errors.createFailed', { ns: 'agentPage' })))
      return null
    }
  }

  /** Throws the unsaved draft away: the form is the stored entity again. */
  const discardDraft = () => {
    clearDraft()
    setLentModel(null)
    setAvatarAttachmentId(undefined)
    setSaveError(null)
  }

  return {
    actions,
    /** What the Design Assistant writes through: the draft on New agent, a proposal on an existing one. */
    assistantActions: autosave.assistantActions,
    removeComputerModel: teamAgent && !modelOnly && agent?.localInferenceBindingId
      ? autosave.removeComputerModel : undefined,
    avatarAttachmentId,
    discardDraft,
    blocker,
    waitingForTools,
    /** Simple setup's cards: the tiers this team is offered, cut to what may be chosen here. */
    capabilityChoices,
    create,
    /** A person's edits; on an existing agent each saves when it is finished. */
    edit,
    isEdit,
    isCreating: createAgent.isPending,
    /** What the Design Assistant is shown: the picker's own offer. */
    choosableModels,
    modelOptions,
    modelOnly,
    modelOptionsError,
    // Only the source of the saved selection can establish that it is gone.
    unconfirmedModel: tierOfOption(state) !== null ? offers === undefined : unreadCatalogue,
    unreadLevels: offers === undefined ? offersQuery : undefined,
    unreadModels: unreadCatalogue && (modelOptions.length > 0 || catalogue.isError) ? {
      query: catalogue,
      errorLabel: privateCreate ? i18n.t('errors.privateModelsLoadFailed', { ns: 'agentPage' })
        : modelCatalogErrorWords(catalogue.error),
    } : undefined,
    modelsLoading: modelOptions.length === 0 && catalogue.isLoading,
    /** This Nessie has no model for where the team's models run, so no tier can be chosen. */
    noTierOffered: tiersSettled && offers !== undefined && offers.length === 0,
    /** Where the team's models run, for the region line and the notices that name it; null until read. */
    tierResidency: offersQuery.data?.residency ?? null,
    /**
     * Said under a level the agent already has and its editor could not
     * choose now: kept because only admins can choose it, or running on
     * another level because it is no longer offered.
     */
    keptLevelNotice: modelOnly ? null : keptLevelNotice(offers ?? [], selectedTier, storedTier, tiersT),
    /** Every level here is for admins only, and this person is not one. */
    onlyAdminLevels: !modelOnly && onlyAdminLevels(offers ?? []),
    /** The selected level as Thinking reads it — its Standard and Deep — or null on a person's own model. */
    thinkingLevel: modelOnly ? null : thinkingLevel,
    /** The tiers have been read (or the read failed): what to draw is known. */
    modelLadderSettled: tiersSettled,
    /** The amount of credits the tiers' estimates are stated for; null when none is. */
    referenceCredits: modelOnly ? null : offersQuery.data?.referenceCredits ?? null,
    onModelSelect,
    /** The local model must be chosen again before this agent can answer on it. */
    localNeedsReselect,
    /** The Design Assistant's changes to an existing agent, waiting for Apply. */
    proposal: autosave.proposal,
    saveError,
    /** The screen's one save line for an existing agent. */
    saveStatus: autosave.status,
    selectedModel: selectedModel ?? null,
    setAvatarAttachmentId,
    state,
    /** Teammates talk to this agent, so its model answers them too. */
    teamAgent: teamAgent && !modelOnly,
    toolCatalog,
  }
}

export type AgentConfigForm = ReturnType<typeof useAgentConfigForm>
