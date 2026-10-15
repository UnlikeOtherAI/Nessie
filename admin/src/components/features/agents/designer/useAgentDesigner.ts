import type { AgentContextStrategy } from '@nessie/schemas'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import type { AgentModelOption } from '../../../../lib/api-client'
import { findModelOption } from './model-options'
import { completeToolSelection, type DesignerToolOption } from '../../../../facades/designer/tool-catalog'
import type {
  AgentDesignerAction,
  AgentDesignerActions,
  AgentEffortValue,
  AgentFormState,
  AgentVisibilityValue,
} from '../../../../facades/designer/types'

// `tools` is a sparse overlay over the org tool catalog: unset keys fall back
// to the tool kind's default (builtin on, connector off) — the same semantics
// the worker applies to `Agent.toolPolicy`.
const DEFAULT_STATE: AgentFormState = {
  effort: 'medium',
  contextStrategy: 'standard',
  model: '',
  localInferenceHostId: '',
  localManifestDigest: '',
  modelSubscriptionId: '',
  name: '',
  provider: '',
  role: 'assistant',
  speakingStyle: '',
  streamingField: null,
  systemPrompt: '',
  todosEnabled: false,
  tools: {},
  visibility: 'team',
  voiceName: '',
}

const reducer = (state: AgentFormState, action: AgentDesignerAction): AgentFormState => {
  switch (action.type) {
    case 'set_name':
      return { ...state, name: action.name }
    case 'set_role':
      return { ...state, role: action.role }
    case 'set_system_prompt':
      return { ...state, systemPrompt: action.prompt }
    case 'append_system_prompt':
      return { ...state, systemPrompt: state.systemPrompt + action.chunk }
    case 'set_model_selection':
      return {
        ...state,
        model: action.option.model,
        localInferenceHostId: action.option.localInferenceHostId ?? '',
        localManifestDigest: action.option.localManifestDigest ?? '',
        modelSubscriptionId: action.option.modelSubscriptionId ?? '',
        provider: action.option.provider,
      }
    case 'set_context_strategy':
      return { ...state, contextStrategy: action.value }
    case 'set_effort':
      return { ...state, effort: action.effort }
    case 'set_todos_enabled':
      return { ...state, todosEnabled: action.enabled }
    case 'set_speaking_style':
      return { ...state, speakingStyle: action.style }
    case 'set_voice_name':
      return { ...state, voiceName: action.voiceName }
    case 'toggle_tool':
      return { ...state, tools: { ...state.tools, [action.toolId]: action.enabled } }
    case 'set_tool_selection':
      return { ...state, tools: action.toolState }
    case 'set_visibility':
      return { ...state, visibility: action.visibility }
    case 'restore':
      return { ...action.state, contextStrategy: action.state.contextStrategy ?? 'standard', streamingField: null }
    case 'set_streaming':
      return { ...state, streamingField: action.field }
    case 'clear_streaming':
      return { ...state, streamingField: null }
    default:
      return state
  }
}

// `streamingField` is a live indicator of the Design Assistant writing into a
// field right now; it belongs to the mount, never to the stored draft.
const sameAsBaseline = (value: AgentFormState, baseline: AgentFormState): boolean =>
  JSON.stringify({ ...value, streamingField: null })
  === JSON.stringify({ ...baseline, streamingField: null })

export const useAgentDesignerState = (
  initialState?: Partial<AgentFormState>,
  // The agent being edited, or undefined for a new one — the draft's entity.
  agentId?: string,
) => {
  const [state, dispatch] = useReducer(reducer, {
    ...DEFAULT_STATE,
    ...initialState,
  })

  // Drafts (docs/navigation/overview.md → "Drafts"): the form is buffered under
  // `draft:agent-designer:<agentId | new>`, so leaving the designer — Back, a
  // reload, a tab close — no longer discards a half-written system prompt.
  // Local only: a debounced PUT would publish an agent's behaviour to every
  // channel it is bound to on every keystroke, and creating one needs a model
  // the form may not have yet, so Save stays the deliberate act.
  // Memoised on `initialState` (itself memoised by useAgentConfigForm), so the
  // mirror effect below can depend on it honestly instead of on a fresh object
  // every render.
  const recordBaseline: AgentFormState = useMemo(
    () => ({ ...DEFAULT_STATE, ...initialState }),
    [initialState],
  )
  // The baseline is the STORED entity as this form knows it: what counts as
  // "nothing unsent", and what a draft clear falls back to. A successful save
  // makes the values just sent the stored entity, so the baseline has to move
  // with them. While it did not, `markSaved`'s clear put the form back to the
  // record read at mount — repainting a save that had just succeeded with the
  // values it replaced, and leaving them there until a reload.
  const [savedBaseline, setSavedBaseline] = useState<AgentFormState | null>(null)
  // The override only bridges the gap until the refetched record arrives; from
  // then on the record is the baseline again, so a change made elsewhere is
  // not measured against a save of ours forever.
  useEffect(() => { setSavedBaseline(null) }, [recordBaseline])
  const baseline = savedBaseline ?? recordBaseline

  const formDraft = useDraft<AgentFormState>(draftKey('agent-designer', agentId ?? 'new'), {
    initial: baseline,
    isEmpty: (value) => sameAsBaseline(value, baseline),
  })
  const {
    clear: clearDraft,
    draft: draftState,
    revision: draftRevision,
    setDraft: setFormDraft,
  } = formDraft

  /**
   * A save landed: these values are the stored entity now.
   *
   * Both halves matter. The baseline moves so the form is measured against
   * what was saved, and the draft is cleared ONTO those same values so the
   * hook's own restore settles the form where it already is rather than
   * dragging it backwards.
   */
  const markSaved = useCallback((saved: AgentFormState) => {
    const settled: AgentFormState = { ...saved, streamingField: null }
    setSavedBaseline(settled)
    clearDraft(settled)
  }, [clearDraft])

  // The reducer stays the single writer of form state, so the draft is written
  // from it rather than replacing it.
  const restoredRevisionRef = useRef<number | null>(null)
  useEffect(() => {
    if (restoredRevisionRef.current === draftRevision) return
    restoredRevisionRef.current = draftRevision
    if (draftRevision === 0) return
    dispatch({ state: draftState, type: 'restore' })
    // The draft's own replacements only; typing goes the other way, so
    // `draftState` — which changes on every keystroke — is deliberately not a
    // dependency: depending on it would restore the reducer from its own echo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftRevision])

  // An untouched form is never mirrored: on mount the reducer still holds the
  // empty baseline until the restore above lands, and writing that baseline
  // first counts as "nothing to store" and deletes the draft the person came
  // back for. Decided by comparison, not by a first-run flag — StrictMode
  // re-runs effects with refs intact, and a flag armed on the first pass let
  // the second pass wipe the draft. Once the form has been edited (or a
  // stored draft restored), clearing it back to the baseline is a real
  // change and does delete the stored draft.
  const mirrorDirtyRef = useRef(false)
  useEffect(() => {
    const untouched = sameAsBaseline(state, baseline)
    if (untouched && !mirrorDirtyRef.current && draftRevision === 0) return
    mirrorDirtyRef.current = true
    setFormDraft(state)
  }, [baseline, draftRevision, setFormDraft, state])

  const setName = useCallback((name: string) => dispatch({ type: 'set_name', name }), [])
  const setRole = useCallback((role: string) => dispatch({ type: 'set_role', role }), [])
  const setSystemPrompt = useCallback(
    (prompt: string) => dispatch({ type: 'set_system_prompt', prompt }),
    [],
  )
  const setModelSelection = useCallback(
    (option: AgentModelOption) => dispatch({ option, type: 'set_model_selection' }),
    [],
  )
  const setContextStrategy = useCallback(
    (value: AgentContextStrategy) => dispatch({ type: 'set_context_strategy', value }), [],
  )
  const setEffort = useCallback(
    (effort: AgentEffortValue) => dispatch({ type: 'set_effort', effort }),
    [],
  )
  const toggleTool = useCallback(
    (toolId: string, enabled: boolean) => dispatch({ type: 'toggle_tool', toolId, enabled }),
    [],
  )
  const setVisibility = useCallback(
    (visibility: AgentVisibilityValue) => dispatch({ type: 'set_visibility', visibility }),
    [],
  )
  const setTodosEnabled = useCallback(
    (enabled: boolean) => dispatch({ enabled, type: 'set_todos_enabled' }),
    [],
  )
  const setSpeakingStyle = useCallback(
    (style: string) => dispatch({ style, type: 'set_speaking_style' }),
    [],
  )
  const setVoiceName = useCallback(
    (voiceName: string) => dispatch({ type: 'set_voice_name', voiceName }),
    [],
  )

  const actions: Omit<AgentDesignerActions, 'applyToolCall'> = {
    dispatch, setEffort, setContextStrategy, setModelSelection, setName, setRole,
    setSpeakingStyle, setSystemPrompt, setVisibility, setTodosEnabled, setVoiceName, toggleTool,
  }
  return { actions, clearDraft, markSaved, state }
}

/** Bind the assistant after the form's audience has selected its catalogue. */
export const useAgentDesignerBindings = (
  form: ReturnType<typeof useAgentDesignerState>,
  modelOptions: AgentModelOption[],
  toolOptions: DesignerToolOption[],
) => {
  const { state, actions: { dispatch } } = form

  const applyToolCall = useCallback((name: string, args: Record<string, unknown>) => {
    switch (name) {
      case 'set_model': {
        const option = findModelOption(
          modelOptions,
          String(args.model ?? ''),
          String(args.provider ?? ''),
        )
        // A pair outside the catalogue could never be saved, so the selection
        // already on the form — the preselected leader, or the user's own
        // choice — is the better answer than clearing it.
        if (option) dispatch({ option, type: 'set_model_selection' })
        break
      }
      case 'set_name':
        dispatch({ type: 'set_name', name: String(args.name ?? '') })
        break
      case 'set_role':
        dispatch({ type: 'set_role', role: String(args.role ?? '') })
        break
      case 'set_system_prompt':
        dispatch({ type: 'set_system_prompt', prompt: String(args.content ?? '') })
        break
      case 'set_tool_selection': {
        if (!Array.isArray(args.toolIds) || !args.toolIds.every((id) => typeof id === 'string')) break
        const toolState = completeToolSelection(state.tools, toolOptions, args.toolIds)
        if (toolState) dispatch({ type: 'set_tool_selection', toolState })
        break
      }
      case 'toggle_tool':
        dispatch({
          type: 'toggle_tool',
          toolId: String(args.toolId ?? ''),
          enabled: Boolean(args.enabled),
        })
        break
      case 'batch_toggle_tools':
        if (Array.isArray(args.tools)) {
          for (const t of args.tools) {
            const tool = t as { enabled?: boolean; toolId?: string }
            if (tool.toolId !== undefined) {
              dispatch({
                type: 'toggle_tool',
                toolId: String(tool.toolId),
                enabled: Boolean(tool.enabled),
              })
            }
          }
        }
        break
    }
  }, [dispatch, modelOptions, state.tools, toolOptions])

  const actions: AgentDesignerActions = {
    ...form.actions,
    applyToolCall,
  }
  return { ...form, actions }
}

export const useAgentDesigner = (
  initialState?: Partial<AgentFormState>,
  modelOptions: AgentModelOption[] = [],
  agentId?: string,
  toolOptions: DesignerToolOption[] = [],
) => useAgentDesignerBindings(useAgentDesignerState(initialState, agentId), modelOptions, toolOptions)
