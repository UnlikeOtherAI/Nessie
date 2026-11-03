import { useEffect, useMemo, useState } from 'react'
import i18n from '../../../../i18n/i18n'
import { useAgentAvailability, useAgentModelOptions, useCreateAgent } from '../../../../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useEffectiveModelTiers } from '../../../../facades/inference-models/model-tiers'
import { useOfferedModelProfiles } from '../../../../facades/inference-profiles/hooks'
import { buildToolPolicy, useDesignerToolCatalog } from '../../../../facades/designer/tool-catalog'
import type { AgentFormState, AgentVisibilityValue } from '../../../../facades/designer/types'
import type { z } from 'zod'
import type { AgentModelFundingSchema } from '@nessie/schemas'
import type { AgentModelOption, AgentRecord } from '../../../../lib/api-client'
import {
  findModelOption, modelOptionKey, modelOptionSource, modelOptionUsesExecutor,
} from '../designer/model-options'
import { modelFundingOptions } from '../designer/model-funding-options'
import { choosableModelOptions } from '../designer/model-picker-rows'
import { capabilityOptions } from '../setup/capability-options'
import { modelCatalogErrorWords } from './model-catalog-error'
import { createBlockedReason } from '../designer/save-readiness'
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
  coreDocuments,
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
    return {
      effort: agent.effort ?? 'medium',
      contextStrategy: agent.systemManaged ? 'standard' : agent.contextStrategy ?? 'standard',
      // A built-in's private local choice names its computer and model build.
      localInferenceHostId: (modelOnly ? funding?.current?.localInferenceHostId : undefined) ?? '',
      localManifestDigest: (modelOnly ? funding?.current?.localManifestDigest : undefined) ?? '',
      model: (modelOnly ? funding?.current?.model ?? funding?.sharedDefault?.model ?? agent.model : agent.model) ?? '',
      // Which linked account the agent already spends, so an edit that never
      // touches the model cannot re-point it at another one.
      modelSubscriptionId: (modelOnly ? funding?.current?.modelSubscriptionId : agent.modelSubscriptionId) ?? '',
      name: agent.name,
      provider: (modelOnly ? funding?.current?.provider ?? funding?.sharedDefault?.provider ?? agent.provider : agent.provider) ?? '',
      role: agent.role,
      speakingStyle: coreDocuments?.find((document) => document.role === 'working_rules')?.markdown
        ?? agent.speakingStyle ?? '',
      systemPrompt: coreDocuments?.find((document) => document.role === 'identity')?.markdown
        ?? agent.systemPrompt ?? '',
      todosEnabled: agent.todosEnabled,
      tools: agent.toolPolicy ?? {},
      visibility: agent.visibility ?? 'team',
      voiceName: agent.voiceName ?? '',
    }
  }, [agent, coreDocuments, initialVisibility, modelOnly, funding])

  const designerState = useAgentDesignerState(initialState, agent?.id)
  const privateCreate = !agent && designerState.state.visibility === 'private'
  const modelOptionsQuery = useAgentModelOptions(agent?.id)
  // Owner-private sources arrive independently: Ledger failure or latency must
  // not block free creation. The ordinary catalogue still offers other keys.
  const privateModelsQuery = useAgentModelOptions(undefined, { enabled: privateCreate, privateCreate: true })
  const allModelOptions = useMemo(() => {
    const ordinary = modelOptionsQuery.data ?? []
    if (!privateCreate) return ordinary
    const owned = privateModelsQuery.data ?? []
    const keys = new Set(owned.map(modelOptionKey))
    return [...owned, ...ordinary.filter(option => !keys.has(modelOptionKey(option)))]
  }, [modelOptionsQuery.data, privateCreate, privateModelsQuery.data])
  const modelOptions = useMemo<AgentModelOption[]>(
    () => (modelOnly
      ? modelFundingOptions(allModelOptions ?? [], agent, funding)
      : isEdit
      ? allModelOptions ?? []
      : privateCreate ? allModelOptions : allModelOptions.filter((option) => !modelOptionUsesExecutor(option))),
    [allModelOptions, isEdit, modelOnly, agent, funding, privateCreate],
  )
  // The organisation's simple choices, when they are on. They only shape what
  // is offered and how it is named — availability stays the one authorization
  // — so a read that failed lists every model rather than blocking the picker.
  const tiersQuery = useEffectiveModelTiers(agent?.id, !modelOnly)
  const modelTiers = !modelOnly && tiersQuery.data?.enabled ? tiersQuery.data.tiers : null
  // The organisation's purpose profiles, offered by name beside the models.
  // Like the choices they only name what is already available, so a read
  // that failed lists the models without them.
  const modelProfiles = useOfferedModelProfiles(!modelOnly).data ?? null
  const choosableModels = useMemo(
    () => choosableModelOptions(modelOptions, modelTiers, modelProfiles),
    [modelOptions, modelProfiles, modelTiers],
  )
  // The levels in force whether or not the picker is restricted to them: what
  // Simple setup offers, as the choices this person may actually make here.
  const modelLadder = modelOnly ? undefined : tiersQuery.data?.ladder
  const capabilityChoices = useMemo(
    () => capabilityOptions(modelLadder ?? [], modelOptions),
    [modelLadder, modelOptions],
  )

  // The assistant writes into the same state, using only the picker's offer.
  const { actions, clearDraft, state } = useAgentDesignerBindings(
    designerState, choosableModels, toolCatalog.options,
  )

  const [avatarAttachmentId, setAvatarAttachmentId] = useState<string | undefined>()
  const [saveError, setSaveError] = useState<string | null>(null)

  // A new agent cannot be saved without a model, and the Design Assistant is
  // never asked to pick one. Lead with the catalogue's first model-service
  // entry — never the picker's first row, which is the person's own plan: a
  // default nobody chose must not spend somebody's personal subscription.
  // Where levels are set, that entry is the lowest level offered, whether or
  // not the picker is restricted to them: the default is the cheapest thing
  // the organisation names — and it waits for the levels to arrive, or a new
  // agent would start on a model they hide.
  const { setModelSelection, setVisibility, dispatch } = actions
  const leadingModel = capabilityChoices[0]?.option
    ?? choosableModels.find((option) => modelOptionSource(option) === 'ledger')
  const tiersSettled = !tiersQuery.isLoading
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
  )
  const localSelection = Boolean(selectedModel && modelOptionUsesExecutor(selectedModel))
  // A stored local choice whose saved proof no longer holds (the session it
  // was saved in ended, or it was saved in another team) is chosen again here.
  const availability = useAgentAvailability(agent?.id, isEdit && localSelection)
  const localNeedsReselect = isEdit && localSelection && availability.data?.reason === 'needs_reauthorization'
  // What Create still needs, said on its button.
  const blocker = state.provider === 'executor/chatgpt' && state.effort === 'none'
    ? i18n.t('config.personalEffortRequired', { ns: 'agentPage' }) : createBlockedReason({
      hasModel: Boolean(selectedModel),
      hasName: Boolean(state.name.trim()),
    }, (key) => i18n.t(key, { ns: 'agents' }))
  const autosave = useAgentAutosave({
    actions, agent, funding, localNeedsReselect, modelOnly, selectedModel, state, instructionsReadable,
  })
  const catalogueError = privateCreate ? privateModelsQuery.isError && modelOptionsQuery.isError
    : modelOptionsQuery.isError
  const modelOptionsError = modelOnly && !funding
    ? i18n.t('funding.failed', { ns: 'settingsConnections' })
    : catalogueError && modelOptions.length === 0 ? modelCatalogErrorWords(
      privateCreate ? privateModelsQuery.error : modelOptionsQuery.error,
    ) : undefined

  const { edit } = autosave
  const onModelSelect = (option: AgentModelOption) => {
    if (option.selectionDisabled) return
    edit.model(option)
  }

  /** Creates the agent; resolves to it, or null when nothing was created. */
  const create = async (): Promise<AgentRecord | null> => {
    if (agent || blocker !== null || !selectedModel) return null
    setSaveError(null)
    try {
      const toolPolicy = buildToolPolicy(toolCatalog.options, state.tools)
      if (localSelection && (!privateCreate || !selectedModel.localInferenceHostId
        || !selectedModel.localManifestDigest)) return null
      const modelSelection = localSelection ? {
        executorModelSelection: { hostId: selectedModel.localInferenceHostId!,
          modelName: selectedModel.model, manifestDigest: selectedModel.localManifestDigest! },
      } : { model: state.model || undefined, modelSubscriptionId: selectedModel.modelSubscriptionId ?? null,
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
    setAvatarAttachmentId(undefined)
    setSaveError(null)
  }

  return {
    actions,
    /** What the Design Assistant writes through: the draft on New agent, a proposal on an existing one. */
    assistantActions: autosave.assistantActions,
    avatarAttachmentId,
    discardDraft,
    blocker,
    /** Simple setup's level cards: the ladder in force, cut to what may be chosen here. */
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
    /** The simple choices in force, or null when the picker lists every model. */
    modelTiers,
    /** The organisation's offered purpose profiles, for the picker's own section. */
    modelProfiles,
    modelsLoading: modelOptions.length === 0 && (privateCreate
      ? privateModelsQuery.isLoading : modelOptionsQuery.isLoading),
    /** Whether any scope has set levels at all, usable here or not. */
    hasModelLadder: (modelLadder?.length ?? 0) > 0,
    /** The levels have been read (or the read failed): what to draw is known. */
    modelLadderSettled: tiersSettled,
    /** The amount of credits the levels' estimates are stated for; null when none is. */
    referenceCredits: modelOnly ? null : tiersQuery.data?.referenceCredits ?? null,
    onModelSelect,
    /** The stored local model must be chosen again before this agent can answer on it. */
    localNeedsReselect,
    /** The Design Assistant's changes to an existing agent, waiting for Apply. */
    proposal: autosave.proposal,
    saveError,
    /** The screen's one save line for an existing agent. */
    saveStatus: autosave.status,
    selectedModel: selectedModel ?? null,
    setAvatarAttachmentId,
    state,
    toolCatalog,
  }
}

export type AgentConfigForm = ReturnType<typeof useAgentConfigForm>
