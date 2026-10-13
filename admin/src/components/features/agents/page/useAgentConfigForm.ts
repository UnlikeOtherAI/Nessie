import { useCallback, useEffect, useMemo, useState } from 'react'
import i18n from '../../../../i18n/i18n'
import { useAgentModelOptions, useCreateAgent, useUpdateAgent } from '../../../../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useEffectiveModelTiers } from '../../../../facades/inference-models/model-tiers'
import { useOfferedModelProfiles } from '../../../../facades/inference-profiles/hooks'
import { buildToolPolicy, useDesignerToolCatalog } from '../../../../facades/designer/tool-catalog'
import type { AgentFormState, AgentVisibilityValue } from '../../../../facades/designer/types'
import type { z } from 'zod'
import type { AgentModelFundingSchema } from '@nessie/schemas'
import { useAssignAgentModelFunding } from '../../../../facades/agents/model-funding'
import { usePrepareLocalInferenceBinding } from '../../../../facades/local-inference/hooks'
import type { AgentModelOption, AgentRecord } from '../../../../lib/api-client'
import {
  findModelOption, modelOptionKey, modelOptionSource, modelOptionUsesExecutor, modelSelectionUpdate,
} from '../designer/model-options'
import { isSharedDefaultChoice, modelFundingOptions } from '../designer/model-funding-options'
import { choosableModelOptions } from '../designer/model-picker-rows'
import { capabilityOptions } from '../setup/capability-options'
import { modelCatalogErrorWords } from './model-catalog-error'
import { saveBlockedReason } from '../designer/save-readiness'
import { useAgentDesignerBindings, useAgentDesignerState } from '../designer/useAgentDesigner'

/** The two canonical documents the form edits as its instructions and manner. */
export type AgentCoreDocument = { markdown: string; role: 'identity' | 'working_rules' }

type AgentConfigFormInput = {
  /** The stored agent being edited; absent for a new one. */
  agent?: AgentRecord
  modelOnly?: boolean
  funding?: z.infer<typeof AgentModelFundingSchema>
  /** `AGENTS.md` and `personality.md` as published, when this reader may read them. */
  coreDocuments?: readonly AgentCoreDocument[]
  /** The audience a new agent starts with, when the doorway already chose one. */
  initialVisibility?: AgentVisibilityValue
}

// The fields an edit saves. Tools are not among them: an existing agent's
// tools have their own writer on the Access tab (it alone may reach the
// protected grants), so the form never sends a policy it did not change. Nor
// are to-dos: their switch saves as it is pressed.
const SAVED_FIELDS = [
  'effort',
  'contextStrategy',
  'localInferenceHostId',
  'localManifestDigest',
  'model',
  'modelSubscriptionId',
  'name',
  'provider',
  'role',
  'speakingStyle',
  'systemPrompt',
  'voiceName',
] as const satisfies ReadonlyArray<keyof AgentFormState>

const MODEL_FIELDS = [
  'model', 'provider', 'modelSubscriptionId', 'localInferenceHostId', 'localManifestDigest',
] as const

const differs = (left: AgentFormState, right: Partial<AgentFormState>): boolean =>
  SAVED_FIELDS.some((field) => JSON.stringify(left[field]) !== JSON.stringify(right[field]))

/**
 * One agent's configuration as a form: what the Instructions and Settings tabs
 * edit, what the create flow fills in, and the one Save behind both.
 *
 * It is the designer's reducer and draft (`useAgentDesigner`) with the page's
 * decisions around it — where the form starts from, which model a new agent
 * leads with, what may be saved and what saving sends. The Design Assistant
 * writes into the same reducer, so a change it makes is a change on this form.
 */
export const useAgentConfigForm = ({
  agent,
  modelOnly = false,
  funding,
  coreDocuments,
  initialVisibility,
}: AgentConfigFormInput) => {
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const isEdit = Boolean(agent)
  // A new agent's tools are part of this form; an edit keeps the catalogue so
  // the assistant is told the policy the agent actually has.
  const toolCatalog = useDesignerToolCatalog(isOrganizationAdmin)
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
  const tiersQuery = useEffectiveModelTiers(agent?.id)
  const modelTiers = !modelOnly && tiersQuery.data?.enabled ? tiersQuery.data.tiers : null
  // The organisation's purpose profiles, offered by name beside the models.
  // Like the choices they only name what is already available, so a read
  // that failed lists the models without them.
  const modelProfiles = useOfferedModelProfiles().data ?? null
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
  const { actions, clearDraft, markSaved, state } = useAgentDesignerBindings(
    designerState, choosableModels, toolCatalog.options,
  )

  const [avatarAttachmentId, setAvatarAttachmentId] = useState<string | undefined>()
  // The binding the stored agent runs on, while its local model stays selected.
  // A newly selected local model has none until Save prepares one.
  const [localBindingId, setLocalBindingId] = useState<string | null>(
    modelOnly ? funding?.currentLocalBindingId ?? null
      : agent?.localInferenceBindingId ?? null,
  )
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
  const updateAgent = useUpdateAgent()
  const assignFunding = useAssignAgentModelFunding(agent?.id ?? '', agent?.teamId ?? undefined)
  const prepareLocal = usePrepareLocalInferenceBinding()
  const isSaving = createAgent.isPending || updateAgent.isPending || assignFunding.isPending
    || prepareLocal.isPending

  const selectedModel = findModelOption(
    modelOptions,
    state.model,
    state.provider,
    state.modelSubscriptionId,
    state.localInferenceHostId,
    state.localManifestDigest,
  )
  const localSelection = Boolean(selectedModel && modelOptionUsesExecutor(selectedModel))
  const blocker = state.provider === 'executor/chatgpt' && state.effort === 'none'
    ? i18n.t('config.personalEffortRequired', { ns: 'agentPage' }) : saveBlockedReason({
      action: isEdit ? 'save' : 'create',
      hasModel: Boolean(selectedModel),
      hasName: Boolean(state.name.trim()),
    }, (key) => i18n.t(key, { ns: 'agents' }))
  const isDirty = modelOnly
    ? MODEL_FIELDS.some((field) => state[field] !== initialState?.[field])
    : isEdit ? differs(state, initialState ?? {}) : true
  const canSave = blocker === null && !isSaving && isDirty
    && (!modelOnly || (Boolean(funding) && !selectedModel?.selectionDisabled))
  const catalogueError = privateCreate ? privateModelsQuery.isError && modelOptionsQuery.isError
    : modelOptionsQuery.isError
  const modelOptionsError = modelOnly && !funding
    ? i18n.t('funding.failed', { ns: 'settingsConnections' })
    : catalogueError && modelOptions.length === 0 ? modelCatalogErrorWords(
      privateCreate ? privateModelsQuery.error : modelOptionsQuery.error,
    ) : undefined

  const onModelSelect = useCallback((option: AgentModelOption) => {
    if (option.selectionDisabled) return
    setModelSelection(option)
    setLocalBindingId(null)
  }, [setModelSelection])

  /**
   * The binding a local selection saves with: the one the agent already runs
   * on, or one prepared now for the model just chosen on the person's own
   * computer. Save activates it; nothing is asked of the computer.
   */
  const localBindingFor = async (agentId: string, option: AgentModelOption): Promise<string> => {
    if (localBindingId) return localBindingId
    if (!option.localInferenceHostId || !option.localManifestDigest) {
      throw new Error(i18n.t('localInference.binding.modelUnavailable', { ns: 'settingsConnections' }))
    }
    const prepared = await prepareLocal.mutateAsync({
      agentId,
      hostId: option.localInferenceHostId,
      manifestDigest: option.localManifestDigest,
      modelName: option.model,
    })
    return prepared.bindingId
  }

  /** Saves the form; resolves to the stored agent, or null when nothing was saved. */
  const save = async (): Promise<AgentRecord | null> => {
    if (blocker !== null || !selectedModel) return null
    setSaveError(null)
    try {
      if (agent && modelOnly) {
        if (!funding || selectedModel.selectionDisabled) return null
        // A built-in also takes a private Ledger or local choice; its shared
        // model is the way back and clears the choice rather than storing a copy.
        const boundId = localSelection ? await localBindingFor(agent.id, selectedModel) : null
        const selection = selectedModel.modelSubscriptionId ? {
          subscriptionId: selectedModel.modelSubscriptionId,
          model: selectedModel.model, provider: selectedModel.provider,
        } : boundId ? {
          localInferenceBindingId: boundId, model: selectedModel.model, provider: selectedModel.provider,
        } : agent.systemManaged && !isSharedDefaultChoice(selectedModel, funding) ? {
          model: selectedModel.model, provider: selectedModel.provider,
        } : null
        if (!selection && (!agent.systemManaged || !funding.canRevoke)) return null
        await assignFunding.mutateAsync({ expectedVersion: funding.version, selection })
        setLocalBindingId(boundId)
        markSaved(state)
        return agent
      }
      if (agent) {
        const boundId = localSelection ? await localBindingFor(agent.id, selectedModel) : null
        const saved = await updateAgent.mutateAsync({
          agentId: agent.id,
          effort: state.effort,
          contextStrategy: state.contextStrategy,
          name: state.name.trim(),
          role: state.role.trim() || 'assistant',
          // Explicit `null`: an emptied field is a decision, and `undefined`
          // would carry the stored value forward instead.
          speakingStyle: state.speakingStyle.trim() || null,
          voiceName: state.voiceName || null,
          systemPrompt: state.systemPrompt,
          // To-dos are not in this body: an existing agent's switch saves on
          // its own as it is pressed (`AgentTodosSetting`).
          ...modelSelectionUpdate(selectedModel, boundId, agent.localInferenceBindingId),
        })
        // The values just sent are the stored agent now.
        setLocalBindingId(boundId)
        markSaved(state)
        return saved
      }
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
      setSaveError(formErrorMessage(error, i18n.t(isEdit ? 'errors.saveFailed' : 'errors.createFailed', { ns: 'agentPage' })))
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
    avatarAttachmentId,
    discardDraft,
    blocker,
    canSave,
    /** Simple setup's level cards: the ladder in force, cut to what may be chosen here. */
    capabilityChoices,
    isDirty,
    isEdit,
    isSaving,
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
    save,
    saveError,
    selectedModel: selectedModel ?? null,
    setAvatarAttachmentId,
    state,
    toolCatalog,
  }
}

export type AgentConfigForm = ReturnType<typeof useAgentConfigForm>
