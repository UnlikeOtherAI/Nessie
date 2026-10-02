import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../lib/api-client'
import {
  buildToolPolicy,
  combineToolCatalogQueries,
  deepCrmToolState,
  useDeepCrmToolSections,
  useDesignerToolCatalog,
  usePersonalAssistantToolCatalog,
  withDeepCrmSections,
} from '../../../facades/designer/tool-catalog'
import { useUpdateAgent } from '../../../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useRefreshDeepCrmAgentTools } from '../../../facades/integrations/deep-crm-hooks'
import {
  useSetAgentToolPolicyEntries,
  useSetAgentToolPolicyEntry,
} from '../../../facades/tool-grants/hooks'
import { useCanEditAgent } from './agent-edit-authority'
import { ToolPicker } from './designer/ToolPicker'
import { useDesignerAssistantPanel } from './designer/DesignerAssistantPanelContext'
import { revealDesignerControl } from './designer/reveal-control'
import { planToolAccessSave, runToolAccessSave } from './tool-access-save'

/**
 * The agent page's Access › Tools and apps: the single place an agent's tool
 * access is managed.
 * Whoever may edit this agent gets the enable/disable switches (the same
 * ToolPicker the create-agent designer uses) plus an inline Save; everyone else
 * sees the resolved read-only list — the same resolution the worker applies at
 * run time. Explicit-grant tools appear off until an owner enables them; tools
 * limited to the Personal Assistant remain unavailable to shared agents. The
 * Personal Assistant itself has its own list: every tool it holds, all on.
 *
 * "May edit" is `canEditAgent`, not the organisation owner role: the steward of
 * a private or person-owned agent, and any entitled member of a team-owned one,
 * may change its tools too.
 */

type AgentAvailableToolsProps = {
  agent: AgentRecord
  /**
   * Whether the switches are offered. A built-in agent is configured through
   * its own surface, so listing its tools is right and offering a competing
   * Save is not. The Personal Assistant never reads it: its list has no
   * switches to offer.
   */
  editable?: boolean
}

const sortedPolicy = (policy: Record<string, boolean>): string =>
  JSON.stringify(
    Object.keys(policy)
      .sort()
      .map((key) => [key, policy[key]]),
  )

const AgentToolsEditor = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agents')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const refreshDeepCrm = useRefreshDeepCrmAgentTools()
  const toolCatalog = useDesignerToolCatalog(isOrganizationAdmin)
  const deepCrm = useDeepCrmToolSections(agent.id)
  const { options } = toolCatalog
  const [toolState, setToolState] = useState<Record<string, boolean>>(
    () => agent.toolPolicy ?? {},
  )
  // DeepCRM rows are drawn from the server's verdict, never from the policy (a
  // stale grant is `true` there and off in a run), so this session's changes
  // to them are kept apart from the policy draft.
  const [deepCrmEdits, setDeepCrmEdits] = useState<Record<string, boolean>>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const updateAgent = useUpdateAgent()
  const setExplicitPolicy = useSetAgentToolPolicyEntry()
  const setExplicitPolicies = useSetAgentToolPolicyEntries()
  const assistantPanel = useDesignerAssistantPanel()

  const deepCrmKeys = useMemo(() => new Set(deepCrm.options.map((option) => option.key)), [deepCrm.options])
  // Generic agent edits must never carry protected explicit grants. Those go
  // through the organisation-management registry writer, which locks and applies a precise
  // allow or revoke for each descriptor. DeepCRM's standard rows are ordinary
  // keys: they ride in the same PUT as the builtins.
  const genericOptions = useMemo(
    () => [
      ...options.filter((option) => !option.protectedExplicit),
      ...deepCrm.options.filter((option) => option.deepCrm?.access === 'standard'),
    ],
    [deepCrm.options, options],
  )
  const drawnState = useMemo(
    () => ({ ...toolState, ...deepCrmToolState(deepCrm.options, deepCrmEdits) }),
    [deepCrm.options, deepCrmEdits, toolState],
  )
  const savedState = useMemo(
    () => ({ ...(agent.toolPolicy ?? {}), ...deepCrmToolState(deepCrm.options) }),
    [agent.toolPolicy, deepCrm.options],
  )
  const explicitChanges = useMemo(
    () => options
      .filter((option) => option.protectedExplicit)
      .filter((option) => (toolState[option.key] ?? option.defaultEnabled)
        !== (agent.toolPolicy?.[option.key] ?? option.defaultEnabled)),
    [agent.toolPolicy, options, toolState],
  )
  const deepCrmExplicitChanges = useMemo(
    () => deepCrm.options.filter((option) => option.deepCrm?.access === 'explicit'
      && !option.locked && drawnState[option.key] !== option.defaultEnabled),
    [deepCrm.options, drawnState],
  )
  // Compare over the visible ordinary set only, so unavailable PA-only grants
  // the server keeps do not make the tab look permanently dirty.
  const savedPolicy = useMemo(
    () => buildToolPolicy(genericOptions, savedState),
    [genericOptions, savedState],
  )
  const nextPolicy = useMemo(
    () => buildToolPolicy(genericOptions, drawnState),
    [genericOptions, drawnState],
  )
  const policyChanged = sortedPolicy(savedPolicy) !== sortedPolicy(nextPolicy)
  const hasMissingExplicitRegistry = explicitChanges.some((option) => !option.registryEntryId)
  const dirty = policyChanged || explicitChanges.length > 0 || deepCrmExplicitChanges.length > 0

  const save = () => {
    if (hasMissingExplicitRegistry) {
      setSaveError(t('tools.protectedToolsLoading'))
      return
    }
    setSaveError(null)
    setSaveNotice(null)
    setSaving(true)
    const steps = planToolAccessSave({
      builtinExplicit: explicitChanges.map((option) => ({
        enabled: toolState[option.key] ?? option.defaultEnabled,
        name: option.label,
        registryEntryId: option.registryEntryId ?? option.key,
      })),
      deepCrmExplicit: deepCrmExplicitChanges.map((option) => ({
        enabled: drawnState[option.key] === true,
        instanceId: option.deepCrm?.instanceId ?? '',
        name: option.label,
        registryEntryId: option.key,
      })),
      policy: policyChanged ? nextPolicy : null,
    })
    void runToolAccessSave(steps, {
      setEntries: (entries) => setExplicitPolicies.mutateAsync({ agentId: agent.id, entries }),
      setEntry: (entry) => setExplicitPolicy.mutateAsync({ agentId: agent.id, ...entry }),
      setPolicy: (toolPolicy) => updateAgent.mutateAsync({ agentId: agent.id, toolPolicy }),
    }).then(async (outcome) => {
      // A standard DeepCRM row moved by the PUT changes the agent-tools
      // verdict too; the edits are dropped only once the fresh verdict is on
      // screen, so a saved switch never flicks back for a frame.
      await refreshDeepCrm()
      setSaving(false)
      if (outcome.removed.length > 0) {
        setSaveNotice(t('deepCrm.removedTools', { tools: outcome.removed.join(', ') }))
      }
      if (!outcome.failure) {
        setDeepCrmEdits({})
        return
      }
      const reason = formErrorMessage(outcome.failure.error, t('tools.saveFailed'))
      setSaveError(outcome.failure.names.length > 0
        ? t('deepCrm.saveFailed', {
          count: outcome.failure.names.length,
          reason,
          tools: outcome.failure.names.join(', '),
        })
        : reason)
    })
  }

  // One door for every change, whoever makes it: a DeepCRM row goes to the
  // DeepCRM edits, anything else to the policy draft.
  const setToolEnabled = useCallback((key: string, enabled: boolean) => {
    if (deepCrmKeys.has(key)) setDeepCrmEdits((previous) => ({ ...previous, [key]: enabled }))
    else setToolState((previous) => ({ ...previous, [key]: enabled }))
  }, [deepCrmKeys])

  // The assistant can stagger many toggles across a batch (`index * 650` in
  // `handleAssistantAction` below); every scheduled timer is tracked here so
  // a tab switch away from this agent before they fire cancels them instead
  // of revealing/toggling a control that is no longer on screen.
  const toolChangeTimers = useRef<number[]>([])

  useEffect(() => () => {
    for (const timer of toolChangeTimers.current) {
      window.clearTimeout(timer)
    }
    toolChangeTimers.current = []
  }, [])

  const changeTool = useCallback((toolId: string, enabled: boolean, delay = 0) => {
    const revealTimer = window.setTimeout(() => {
      revealDesignerControl(`agent-tool-${toolId}`)
      // Let the smooth reveal begin before changing the same switch a person
      // would click. This preserves the visible cause-and-effect relationship.
      const toggleTimer = window.setTimeout(() => setToolEnabled(toolId, enabled), 180)
      toolChangeTimers.current.push(toggleTimer)
    }, delay)
    toolChangeTimers.current.push(revealTimer)
  }, [setToolEnabled])

  const handleAssistantAction = useCallback((name: string, args: Record<string, unknown>) => {
    if (name === 'toggle_tool') {
      if (typeof args.toolId !== 'string' || !args.toolId) return false
      // Draft only: an assistant cannot press Save or bypass the owner writer.
      changeTool(args.toolId, Boolean(args.enabled))
      return true
    }

    if (name !== 'batch_toggle_tools' || !Array.isArray(args.tools)) return false
    args.tools.forEach((item, index) => {
      const tool = item as { enabled?: unknown; toolId?: unknown }
      if (typeof tool.toolId === 'string') {
        changeTool(tool.toolId, Boolean(tool.enabled), index * 650)
      }
    })
    return true
  }, [changeTool])

  useEffect(() => {
    assistantPanel?.registerActionHandler(handleAssistantAction)
    return () => assistantPanel?.registerActionHandler(null)
  }, [assistantPanel, handleAssistantAction])

  const pickerGroups = useMemo(
    () => withDeepCrmSections(toolCatalog.groups, deepCrm.groups),
    [deepCrm.groups, toolCatalog.groups],
  )
  const pending = saving || updateAgent.isPending || setExplicitPolicy.isPending
    || setExplicitPolicies.isPending

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-end gap-3">
        <button
          className="admin-button admin-button-primary flex-shrink-0"
          disabled={!dirty || toolCatalog.isLoading || deepCrm.isLoading || hasMissingExplicitRegistry
            || pending}
          onClick={save}
          type="button"
        >
          {pending ? t('tools.saving') : t('tools.saveChanges')}
        </button>
      </div>
      {!isOrganizationAdmin ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {t('tools.protectedAccessOwnerOnly')}
        </p>
      ) : null}
      {saveError ? <p className="text-sm text-[color:var(--danger)]" role="alert">{saveError}</p> : null}
      {saveNotice ? <p className="text-sm text-[color:var(--tx2)]" role="status">{saveNotice}</p> : null}
      <ToolPicker
        groups={pickerGroups}
        onToggle={setToolEnabled}
        query={combineToolCatalogQueries(toolCatalog, deepCrm)}
        toolState={drawnState}
      />
    </div>
  )
}

/**
 * The same list, without the switches. It is `ToolPicker` in read-only mode
 * rather than a second renderer: the previous copy had drifted into its own
 * grouping, its own cards and no search at all, so a non-owner saw a different
 * catalogue from the one the owner was editing.
 */
const AgentToolsReadOnly = ({ agent }: { agent: AgentRecord }) => {
  const toolCatalog = useDesignerToolCatalog(false)
  // The DeepCRM agent-tools route admits ordinary agents and the PA, whose
  // own renderer is below. Built-in specialists use their actual tool policy.
  const deepCrm = useDeepCrmToolSections(agent.systemManaged ? null : agent.id)

  return (
    <ToolPicker
      groups={withDeepCrmSections(toolCatalog.groups, deepCrm.groups)}
      onToggle={() => undefined}
      query={agent.systemManaged ? toolCatalog : combineToolCatalogQueries(toolCatalog, deepCrm)}
      readOnly
      toolState={{ ...(agent.toolPolicy ?? {}), ...deepCrmToolState(deepCrm.options) }}
    />
  )
}

/**
 * The Personal Assistant's tools. It is its person's own delegate and holds
 * every tool it is eligible for whatever its policy says, so this is the whole
 * catalogue — its Personal-Assistant-only tools included, which a shared
 * agent's list leaves out — each on, with nothing to switch. It is read from
 * the live catalogue, so a tool added later appears here without a change.
 */
const PersonalAssistantTools = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agents')
  const toolCatalog = usePersonalAssistantToolCatalog(agent.todosEnabled)
  // Every DeepCRM tool of each team it is set up for: the projection grants
  // the assistant each new explicit row. Drawn as the server reads it.
  const deepCrm = useDeepCrmToolSections(agent.id)

  return (
    <div className="grid gap-3" data-testid="personal-assistant-tools">
      <p className="text-xs leading-5 text-[color:var(--tx3)]">
        {t(agent.todosEnabled
          ? 'tools.personalAssistantAllTools'
          : 'tools.personalAssistantAllToolsExceptTodos')}
        {deepCrm.groups.length > 0 ? ` ${t('deepCrm.personalAssistantTools')}` : ''}
      </p>
      <ToolPicker
        groups={withDeepCrmSections(toolCatalog.groups, deepCrm.groups)}
        onToggle={() => undefined}
        query={combineToolCatalogQueries(toolCatalog, deepCrm)}
        readOnly
        toolState={deepCrmToolState(deepCrm.options)}
      />
    </div>
  )
}

export const AgentAvailableTools = ({ agent, editable = true }: AgentAvailableToolsProps) => {
  const canEdit = useCanEditAgent(agent)

  if (agent.agentKind === 'personal_assistant') return <PersonalAssistantTools agent={agent} />

  return canEdit && editable ? (
    <AgentToolsEditor agent={agent} />
  ) : (
    <AgentToolsReadOnly agent={agent} />
  )
}
