import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignerToolCatalogQuery, DesignerToolGroup } from '../../../../facades/designer/tool-catalog'
import type { AgentModelOption } from '../../../../lib/api-client'
import { Link } from 'react-router-dom'
import type { AgentDesignerActions, AgentEffortValue, AgentFormState } from '../../../../facades/designer/types'
import { AgentSpeechFieldset } from './AgentSpeechFieldset'
import { AgentModelField } from './AgentModelField'
import { RunLimitsFieldset } from './RunLimitsFieldset'
import { STREAMING_HIGHLIGHT_CLASS } from './streaming-highlight'
import { ToolPicker } from './ToolPicker'
import { Switch } from '../../../primitives/Switch'
import { TabBar } from '../../../primitives/TabBar'
import { AgentVisibilityPicker } from '../AgentVisibilityPicker'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Card } from '../../../shared/Card'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'

type AgentDesignerFormProps = {
  actions: AgentDesignerActions
  agentId?: string
  canManageExplicitTools: boolean
  canManageTodos: boolean
  /**
   * A lead-in note rendered above the first field. It exists so a form nobody
   * may save can still say why, in the ordinary layout, rather than being
   * replaced by a card that explains it.
   */
  leadIn?: ReactNode
  modelOptions: AgentModelOption[]
  modelOptionsError?: string
  modelsLoading: boolean
  parentAgentName?: string
  onSectionChange: (section: AgentDesignerSection) => void
  onLocalBindingChange: (bindingId: string | null) => void
  onModelSelect: (option: AgentModelOption) => void
  /**
   * Render every control disabled and offer no way to change anything. A reader
   * who may not edit this agent sees the *same* form — same sections, same
   * order, same controls in the same places — simply not theirs to touch. It is
   * one prop rather than a second render path precisely so the two can never
   * drift into describing different agents (Rule zero #4).
   */
  readOnly?: boolean
  section: AgentDesignerSection
  // Tools live on the agent detail page's Tools tab for an existing agent; the
  // designer only shows the picker while creating one (no Tools tab yet).
  showTools?: boolean
  state: AgentFormState
  toolGroups: DesignerToolGroup[]
  toolsQuery: DesignerToolCatalogQuery
  visibilityReadOnly?: boolean
}

// Reasoning effort maps only to the provider's `reasoning_effort` — how hard
// the model thinks per turn. Spend ceilings live in the Run limits fieldset.
const EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh'] as const

export type AgentDesignerSection = 'basics' | 'model' | 'behavior' | 'todos' | 'tools'

export const AGENT_DESIGNER_SECTION_VALUES: readonly AgentDesignerSection[] = [
  'basics',
  'model',
  'behavior',
  'todos',
  'tools',
]

const DESIGNER_SECTIONS: ReadonlyArray<{
  label: string
  value: AgentDesignerSection
}> = [
  { label: 'Basics', value: 'basics' },
  { label: 'Model', value: 'model' },
  { label: 'Behavior', value: 'behavior' },
  { label: 'To-dos', value: 'todos' },
  { label: 'Built-in tools', value: 'tools' },
]

export const AgentDesignerForm = ({
  actions,
  agentId,
  canManageExplicitTools,
  canManageTodos,
  leadIn,
  modelOptions,
  modelOptionsError,
  modelsLoading,
  parentAgentName,
  onSectionChange,
  onLocalBindingChange,
  onModelSelect,
  readOnly = false,
  section,
  showTools = true,
  state,
  toolGroups,
  toolsQuery,
  visibilityReadOnly = false,
}: AgentDesignerFormProps) => {
  const { t } = useTranslation('agents')
  const isStreaming = (field: string) => state.streamingField === field
  const highlightClass = (field: string) => (isStreaming(field) ? STREAMING_HIGHLIGHT_CLASS : '')
  const selectedModel = modelOptions.find(
    (option) => option.model === state.model && option.provider === state.provider,
  )

  return (
    <div className="grid gap-5">
      <TabBar<AgentDesignerSection>
        ariaLabel={t('designer.sections.ariaLabel')}
        idPrefix="agent-designer-section"
        items={(showTools ? DESIGNER_SECTIONS : DESIGNER_SECTIONS.slice(0, -1)).map((value) => ({
          label: t(`designer.sections.${value}`), value,
        }))}
        onChange={onSectionChange}
        value={section}
      />

      <div hidden={section !== 'basics'}>
        <div className="grid gap-5">
          {leadIn}

          {/* Parent agent (read-only, shown only when creating a child) */}
          {parentAgentName !== undefined && (
            <FormField label={t('designer.parentAgent')}>
              <Input
                className="cursor-default opacity-60"
                readOnly
                tabIndex={-1}
                value={parentAgentName}
              />
            </FormField>
          )}

          {/* Name and Role pin their ids (`agent-name`, `agent-role`): the Design
              Assistant's reveal-and-focus animation
              (`designer/reveal-control.ts`) resolves them with
              `document.getElementById`, so a generated id would break it. */}
          <FormField id="agent-name" label={t('designer.name')}>
            <Input
              autoComplete="off"
              className={highlightClass('name')}
              disabled={readOnly}
              onChange={(e) => actions.setName(e.target.value)}
              placeholder={t('designer.namePlaceholder')}
              value={state.name}
            />
          </FormField>

          <FormField id="agent-role" label={t('designer.role')}>
            <Input
              autoComplete="off"
              className={highlightClass('role')}
              disabled={readOnly}
              onChange={(e) => actions.setRole(e.target.value)}
              placeholder={t('designer.rolePlaceholder')}
              value={state.role}
            />
          </FormField>

          <AgentVisibilityPicker
            onChange={actions.setVisibility}
            readOnly={visibilityReadOnly || readOnly}
            value={state.visibility}
          />

          <FormField id="agent-system-prompt" label={t('designer.systemPrompt')}>
            <Textarea
              autoComplete="off"
              className={['resize-none', highlightClass('systemPrompt')].filter(Boolean).join(' ')}
              disabled={readOnly}
              mono
              onChange={(e) => actions.setSystemPrompt(e.target.value)}
              placeholder={t('designer.instructionsPlaceholder')}
              rows={12}
              size="compact"
              value={state.systemPrompt}
            />
          </FormField>
        </div>
      </div>

      <div hidden={section !== 'model'}>
        <AgentModelField
          agentId={agentId}
          disabled={readOnly}
          error={modelOptionsError}
          loading={modelsLoading}
          model={state.model}
          onSelect={onModelSelect}
          onLocalBindingChange={onLocalBindingChange}
          options={modelOptions}
          provider={state.provider}
          selected={selectedModel ?? null}
          streaming={isStreaming('model')}
        />
      </div>

      <div hidden={section !== 'behavior'}>
        <div className="grid gap-5">
          <FormField
            help={t('designer.effortHelp')}
            label={t('designer.effort')}
          >
            <Select
              disabled={readOnly}
              onChange={(e) => actions.setEffort(e.target.value as AgentEffortValue)}
              value={state.effort}
            >
              {EFFORTS.map((effort) => (
                <option key={effort} value={effort}>
                  {`${t(`designer.efforts.${effort}.label`)} — ${t(`designer.efforts.${effort}.hint`)}`}
                </option>
              ))}
            </Select>
          </FormField>

          <RunLimitsFieldset
            disabled={readOnly}
            onChange={actions.setRunLimit}
            value={state.runLimits}
          />

          <AgentSpeechFieldset
            disabled={readOnly}
            onSpeakingStyleChange={actions.setSpeakingStyle}
            onVoiceNameChange={actions.setVoiceName}
            speakingStyle={state.speakingStyle}
            voiceName={state.voiceName}
          />
        </div>
      </div>

      <div hidden={section !== 'todos'}>
        <Card className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <SectionLabel size="sm">{t('designer.todos.title')}</SectionLabel>
            <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
              {t('designer.todos.description')}
            </p>
            <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
              {t('designer.todos.privacy')}
            </p>
            {!canManageTodos && !readOnly ? (
              <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
                {t('designer.todos.ownerOnly')}
              </p>
            ) : null}
          </div>
          <Switch
            checked={state.todosEnabled}
            disabled={!canManageTodos || readOnly}
            label={t('designer.todos.enable')}
            onChange={actions.setTodosEnabled}
          />
        </Card>
      </div>

      {showTools ? (
        <div hidden={section !== 'tools'}>
          <div className="grid gap-1.5">
            <SectionLabel>{t('designer.tools.title')}</SectionLabel>
            <p className="text-xs text-[color:var(--tx3)]">
              {t('designer.tools.accessHelp')}
            </p>
            <p className="text-xs text-[color:var(--tx3)]">
              {t('designer.tools.protectedHelp')}{' '}
              {canManageExplicitTools ? (
                <>
                  Manage them in the <Link className="underline" to="/admin/advanced/tools">Tool registry</Link>.
                </>
              ) : (
                t('designer.tools.ownerManages')
              )}
            </p>
            <p className="text-xs text-[color:var(--tx3)]">
              Executor operations require a separate exact executor-agent-operation grant.{' '}
              <Link className="underline" to="/admin/computers">Manage executors and access</Link>.
            </p>
            <ToolPicker
              groups={toolGroups}
              onToggle={actions.toggleTool}
              query={toolsQuery}
              readOnly={readOnly}
              toolState={state.tools}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
