import { ADVERTISING_OPERATIONS } from '@nessie/schemas'
import type { DesignerToolOption } from '../../../facades/designer/tool-catalog'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../lib/api-client'
import {
  combineToolCatalogQueries,
  deepCrmToolState,
  useDeepCrmToolSections,
  useDesignerToolCatalog,
  usePersonalAssistantToolCatalog,
  withDeepCrmSections,
} from '../../../facades/designer/tool-catalog'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { Button } from '../../primitives/Button'
import { useCanEditAgent } from './agent-edit-authority'
import { ToolPicker } from './designer/ToolPicker'
import { useDesignerAssistantPanel } from './designer/DesignerAssistantPanelContext'
import { revealDesignerControl } from './designer/reveal-control'
import { designerReviewTools, reviewToolChanges, toolSuggestion } from './designer/tool-suggestions'
import { remainingDeepCrmTools } from './tool-access-save'
import { useToolAccessAutosave } from './useToolAccessAutosave'

/**
 * The agent page's Access › Tools and apps: the single place an agent's tool
 * access is managed.
 * Whoever may edit this agent gets the enable/disable switches (the same
 * ToolPicker the create-agent designer uses), each saved as it is pressed, and
 * a switch on every section that moves all of its rows at once; everyone else
 * sees the resolved read-only list — the same resolution the worker applies at
 * run time. Explicit-grant tools and capabilities (Project operator, Create
 * projects) appear off until an organisation owner or admin switches them on,
 * and only they see those rows; tools limited to the Personal Assistant remain
 * unavailable to shared agents. The Personal Assistant itself has its own
 * list: every tool it holds, all on.
 *
 * "May edit" is `canEditAgent`, not the organisation owner role: the steward of
 * a private or person-owned agent, and any entitled member of a team-owned one,
 * may change its tools too.
 */

type AgentAvailableToolsProps = {
  agent: AgentRecord
  /**
   * Whether the switches are offered. A built-in agent is configured through
   * its own surface, so listing its tools is right and offering competing
   * switches is not. The Personal Assistant never reads it: its list has no
   * switches to offer.
   */
  editable?: boolean
}

export const useAgentAccessCatalog = (agent: AgentRecord, admin: boolean) => {
  const catalog = useDesignerToolCatalog(admin, admin)
  const { t: recruits } = useTranslation('recruits')
  const advertising = agent.recruitKey === 'advertising-agent'
  return useMemo(() => {
    if (!advertising) return { ...catalog, advertising }
    const tools = ADVERTISING_OPERATIONS.map(({ name, write }): DesignerToolOption => ({
      key: name, label: recruits('advertising.operations.' + name), code: name, group: 'AdGoes.live',
      description: recruits(write ? 'advertising.writeApproval' : 'advertising.read'),
      kind: 'mcp', defaultEnabled: true, allowMode: false,
    }))
    return { ...catalog, advertising, options: [...catalog.options.filter(tool => tool.kind === 'builtin'), ...tools],
      groups: [...catalog.groups.filter(group => group.tools.some(tool => tool.kind === 'builtin')),
        { id: 'adgoes', name: 'AdGoes.live', tools }] }
  }, [advertising, catalog, recruits])
}

export function useAgentToolsEditor(agent: AgentRecord) {
  const { t } = useTranslation('agents')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  // Owners and admins see the protected rows too: they are the ones who grant
  // them, through the registry writer, never the generic agent write.
  const toolCatalog = useAgentAccessCatalog(agent, isOrganizationAdmin)
  const deepCrm = useDeepCrmToolSections(toolCatalog.advertising ? null : agent.id)
  const [removed, setRemoved] = useState(() => new Set<string>())
  const onRemoved = useCallback((ids: string[]) => setRemoved(previous => new Set([...previous, ...ids])), [])
  const sections = useMemo(() => remainingDeepCrmTools(deepCrm.groups, removed), [deepCrm.groups, removed])
  const crmTools = useMemo(() => sections.flatMap(section => section.tools), [sections])
  const ready = !toolCatalog.isLoading && !deepCrm.isLoading && !toolCatalog.isError && !deepCrm.isError
  const access = useToolAccessAutosave({
    agent,
    catalogReady: ready,
    deepCrmOptions: crmTools,
    onRemoved,
    options: toolCatalog.options,
  })
  const { setToolEnabled } = access
  const assistantPanel = useDesignerAssistantPanel()
  const setProposed = assistantPanel?.setSuggestions
  const ordinary = useMemo(() => designerReviewTools([...toolCatalog.options, ...crmTools]),
    [toolCatalog.options, crmTools])
  const proposed = ready ? reviewToolChanges(ordinary, access.drawnState, assistantPanel?.suggestions ?? {}) : {}

  const press = useCallback((key: string, enabled: boolean) => {
    setProposed?.(previous => {
      if (!(key in previous)) return previous
      const next = { ...previous }
      delete next[key]
      return next
    })
    setToolEnabled(key, enabled)
  }, [setProposed, setToolEnabled])

  const applyProposed = () => {
    for (const [key, enabled] of Object.entries(proposed)) setToolEnabled(key, enabled)
    setProposed?.({})
  }

  const handleAssistantAction = useCallback((name: string, args: Record<string, unknown>) => {
    // Own even a refused call. Falling through would edit the hidden About form instead.
    const suggestion = toolSuggestion(name, args, ordinary)
    if (!suggestion) return true
    const toolId = Object.keys(reviewToolChanges(ordinary, access.drawnState, suggestion))[0]
    if (toolId) revealDesignerControl(`agent-tool-${toolId}`)
    // A batch is one decision. Staggering its state with timers let later rows undo Discard.
    setProposed?.(previous => reviewToolChanges(ordinary, access.drawnState,
      name === 'set_tool_selection' ? suggestion : { ...previous, ...suggestion }))
    return true
  }, [access.drawnState, ordinary, setProposed])

  useEffect(() => {
    if (!ready) return
    assistantPanel?.registerActionHandler(handleAssistantAction)
    return () => assistantPanel?.registerActionHandler(null)
  }, [assistantPanel, handleAssistantAction, ready])

  const pickerGroups = useMemo(
    () => withDeepCrmSections(toolCatalog.groups, sections),
    [sections, toolCatalog.groups],
  )
  const proposedCount = Object.keys(proposed).length

  return { t, isOrganizationAdmin, proposedCount, setProposed, applyProposed, access, pickerGroups,
    press, toolCatalog, deepCrm, proposed }
}

const AgentToolsEditor = ({ agent }: { agent: AgentRecord }) => {
  const { t, isOrganizationAdmin, proposedCount, setProposed, applyProposed, access, pickerGroups,
    press, toolCatalog, deepCrm, proposed } = useAgentToolsEditor(agent)
  return (
    <div className="grid gap-4">
      {!isOrganizationAdmin ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {t('tools.protectedAccessOwnerOnly')}
        </p>
      ) : null}
      {proposedCount > 0 ? (
        <div
          className={[
            'flex flex-wrap items-center justify-between gap-3 rounded-lg border',
            'border-[color:var(--sep)] px-3 py-2',
          ].join(' ')}
          data-testid="agent-tools-proposed"
        >
          <p className="text-sm text-[color:var(--tx2)]">{t('tools.assistantProposed', { count: proposedCount })}</p>
          <span className="flex items-center gap-2">
            <Button compact onClick={() => setProposed?.({})} variant="secondary">
              {t('tools.discardProposed')}
            </Button>
            <Button compact onClick={applyProposed} variant="primary">
              {t('tools.applyProposed')}
            </Button>
          </span>
        </div>
      ) : null}
      {access.error ? <p className="text-sm text-[color:var(--danger)]" role="alert">{access.error}</p> : null}
      {/* Always present, one line tall: a press never pushes the list down. */}
      <p className="-my-2 h-4 text-xs text-[color:var(--tx3)]" data-testid="agent-tools-save-status" role="status">
        {access.saving ? t('tools.saving') : access.notice ?? ''}
      </p>
      <ToolPicker
        groups={pickerGroups}
        onToggle={press}
        query={combineToolCatalogQueries(toolCatalog, deepCrm)}
        toolState={{ ...access.drawnState, ...proposed }}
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
  const toolCatalog = useAgentAccessCatalog(agent, false)
  // The DeepCRM agent-tools route admits ordinary agents and the PA, whose
  // own renderer is below. Built-in specialists use their actual tool policy.
  const deepCrm = useDeepCrmToolSections(agent.systemManaged || toolCatalog.advertising ? null : agent.id)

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
    <AgentToolsEditor agent={agent} key={agent.id} />
  ) : (
    <AgentToolsReadOnly agent={agent} />
  )
}
