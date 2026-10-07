import type { AgentEffortValue } from '../../../../facades/designer/types'
import { AgentContextStrategySchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Switch } from '../../../primitives/Switch'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { AgentVisibilityPicker } from '../AgentVisibilityPicker'
import { AgentModelField } from '../designer/AgentModelField'
import { AgentMannerField, AgentVoiceField } from '../designer/AgentSpeechFieldset'
import { RunLimitsFieldset } from '../designer/RunLimitsFieldset'
import { STREAMING_HIGHLIGHT_CLASS } from '../designer/streaming-highlight'
import type { AgentConfigForm } from './useAgentConfigForm'

/**
 * The agent's configuration fields, in the groups the page's tabs hold them
 * in. Every group renders the same controls for every reader: a person who
 * may not change the agent sees them inert, through each group's own
 * `<fieldset disabled>`, never a second read-only rendering that could drift.
 *
 * Name, role, instructions and model keep their fixed ids (`agent-name`,
 * `agent-role`, `agent-system-prompt`, `agent-model`): the Design Assistant's
 * reveal (`designer/reveal-control.ts`) finds them with `getElementById`.
 */

type FieldsProps = {
  form: AgentConfigForm
  readOnly: boolean
}

const highlight = (form: AgentConfigForm, field: string): string =>
  form.state.streamingField === field ? STREAMING_HIGHLIGHT_CLASS : ''

export const AgentNameRoleFields = ({
  form,
  readOnly,
  sideBySide = false,
}: FieldsProps & { /** Simple setup's row: the two short fields share a line from `md`. */ sideBySide?: boolean }) => {
  const { t } = useTranslation('agentPage')
  return (
  <fieldset
    className={['grid gap-5 border-0 p-0', sideBySide ? 'md:grid-cols-2' : ''].filter(Boolean).join(' ')}
    disabled={readOnly}
  >
    <FormField id="agent-name" label={t('config.name')}>
      <Input
        autoComplete="off"
        className={highlight(form, 'name')}
        onChange={(event) => form.actions.setName(event.target.value)}
        placeholder={t('config.namePlaceholder')}
        value={form.state.name}
      />
    </FormField>
    <FormField id="agent-role" label={t('config.role')}>
      <Input
        autoComplete="off"
        className={highlight(form, 'role')}
        onChange={(event) => form.actions.setRole(event.target.value)}
        placeholder={t('config.rolePlaceholder')}
        value={form.state.role}
      />
    </FormField>
  </fieldset>
  )
}

/** Chosen once, when the agent is created; an existing agent shows it fixed. */
export const AgentVisibilityField = ({ form, readOnly }: FieldsProps) => (
  <AgentVisibilityPicker
    onChange={form.actions.setVisibility}
    readOnly={readOnly || form.isEdit}
    value={form.state.visibility}
  />
)

export const AgentInstructionsField = ({ form, readOnly }: FieldsProps) => {
  const { t } = useTranslation('agentPage')
  return (
  <fieldset className="grid gap-1.5 border-0 p-0" disabled={readOnly}>
    <FormField
      help={t('config.instructionsHelp')}
      id="agent-system-prompt"
      label={t('config.instructions')}
    >
      <Textarea
        autoComplete="off"
        className={['resize-none', highlight(form, 'systemPrompt')].filter(Boolean).join(' ')}
        mono
        onChange={(event) => form.actions.setSystemPrompt(event.target.value)}
        placeholder={t('config.instructionsPlaceholder')}
        rows={12}
        size="compact"
        value={form.state.systemPrompt}
      />
    </FormField>
  </fieldset>
  )
}

export const AgentMannerFields = ({ form, readOnly }: FieldsProps) => (
  <AgentMannerField
    disabled={readOnly}
    onSpeakingStyleChange={form.actions.setSpeakingStyle}
    speakingStyle={form.state.speakingStyle}
  />
)

// Reasoning effort maps only to the provider's reasoning effort — how hard the
// model thinks per turn. What a task may spend is Run limits' question.
export const AgentModelFields = ({ agentId, form, readOnly }: FieldsProps & { agentId?: string }) => {
  const { t } = useTranslation('agentPage')
  const efforts: { hint: string; label: string; value: AgentEffortValue }[] = [
    { hint: t('config.effortHints.none'), label: t('config.efforts.none'), value: 'none' },
    { hint: t('config.effortHints.low'), label: t('config.efforts.low'), value: 'low' },
    { hint: t('config.effortHints.medium'), label: t('config.efforts.medium'), value: 'medium' },
    { hint: t('config.effortHints.high'), label: t('config.efforts.high'), value: 'high' },
    { hint: t('config.effortHints.ultra'), label: t('config.efforts.ultra'), value: 'xhigh' },
  ]
  return (
  <div className="grid gap-5">
    <AgentModelField
      agentId={agentId}
      disabled={readOnly && !form.modelOnly}
      error={form.modelOptionsError}
      loading={form.modelsLoading}
      model={form.state.model}
      onLocalBindingChange={form.setLocalBindingId}
      onSelect={form.onModelSelect}
      options={form.modelOptions}
      provider={form.state.provider}
      selected={form.selectedModel}
      streaming={form.state.streamingField === 'model'}
      tiers={form.modelTiers}
    />
    <fieldset className="grid gap-5 border-0 p-0" disabled={readOnly}>
      <FormField
        help={t('config.effortHelp')}
        label={t('config.effort')}
      >
        <Select
          onChange={(event) => form.actions.setEffort(event.target.value as AgentEffortValue)}
          value={form.state.effort}
        >
          {efforts.map((effort) => (
            <option key={effort.value} value={effort.value}>
              {`${effort.label} — ${effort.hint}`}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="agent-context-strategy" label={t('config.contextStrategy')} help={t('config.contextHelp')}>
        <Select
          value={form.state.contextStrategy}
          onChange={(event) => form.actions.setContextStrategy(AgentContextStrategySchema.parse(event.target.value))}
        >
          <option value="standard">{t('config.contextStandard')}</option>
          <option value="agent_managed">{t('config.contextManaged')}</option>
        </Select>
      </FormField>
    </fieldset>
    <RunLimitsFieldset
      disabled={readOnly}
      onChange={form.actions.setDefaultRunCreditCap}
      value={form.state.defaultRunCreditCap}
    />
    <AgentVoiceField
      disabled={readOnly}
      onVoiceNameChange={form.actions.setVoiceName}
      voiceName={form.state.voiceName}
    />
  </div>
  )
}

/**
 * The to-dos switch. Turning it on or off is an organisation owner's change
 * (the route's own `todosEnabled` gate), so anybody else sees it fixed with
 * who can change it.
 */
export const AgentTodosSetting = ({
  canManageTodos,
  form,
  readOnly,
}: FieldsProps & { canManageTodos: boolean }) => {
  const { t } = useTranslation('agentPage')
  return (
  <div className="flex items-start justify-between gap-4">
    <div className="min-w-0">
      <p className="text-sm leading-6 text-[color:var(--tx2)]">
        {t('config.todosHelp')}
      </p>
      {!canManageTodos && !readOnly ? (
        <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
          {t('config.todosOwnerOnly')}
        </p>
      ) : null}
    </div>
    <Switch
      checked={form.state.todosEnabled}
      disabled={!canManageTodos || readOnly}
      label={t('config.enableTodos')}
      onChange={form.actions.setTodosEnabled}
    />
  </div>
  )
}
