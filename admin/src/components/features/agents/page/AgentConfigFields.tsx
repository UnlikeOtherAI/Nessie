import type { AgentEffortValue } from '../../../../facades/designer/types'
import { AgentContextStrategySchema } from '@nessie/schemas'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdateAgent } from '../../../../facades/agents/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { AgentRecord } from '../../../../lib/api-client'
import { SettingsRow } from '../../../shared/SettingsRows'
import { QueryState } from '../../../shared/QueryState'
import { Switch } from '../../../primitives/Switch'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { AgentVisibilityPicker } from '../AgentVisibilityPicker'
import { AgentModelField } from '../designer/AgentModelField'
import { isTierOption } from '../../model-tiers/tier-options'
import { AgentMannerField, AgentVoiceField } from '../designer/AgentSpeechFieldset'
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
 *
 * Every control edits through `form.edit`: on an existing agent a choice saves
 * when it is made and text when typing rests. Leaving a field or pressing
 * Enter in a one-line field flushes the pending edit (`useAgentAutosave`).
 */

type FieldsProps = {
  form: AgentConfigForm
  readOnly: boolean
}

const highlight = (form: AgentConfigForm, field: string): string =>
  form.state.streamingField === field ? STREAMING_HIGHLIGHT_CLASS : ''

/** Enter finishes a one-line field, as leaving it does. */
const commitOnEnter = (commit: () => void) => (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === 'Enter') commit()
}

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
    <FormField
      // An existing agent keeps the name it has until it is given another.
      error={form.isEdit && !form.state.name.trim() ? t('config.nameRequired') : undefined}
      id="agent-name"
      label={t('config.name')}
    >
      <Input
        autoComplete="off"
        className={highlight(form, 'name')}
        onBlur={form.edit.commitName}
        onChange={(event) => form.edit.name(event.target.value)}
        onKeyDown={commitOnEnter(form.edit.commitName)}
        placeholder={t('config.namePlaceholder')}
        value={form.state.name}
      />
    </FormField>
    <FormField id="agent-role" label={t('config.role')}>
      <Input
        autoComplete="off"
        className={highlight(form, 'role')}
        onBlur={form.edit.commitRole}
        onChange={(event) => form.edit.role(event.target.value)}
        onKeyDown={commitOnEnter(form.edit.commitRole)}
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
        onBlur={form.edit.commitText}
        onChange={(event) => form.edit.systemPrompt(event.target.value)}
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
    onCommit={form.edit.commitText}
    onSpeakingStyleChange={form.edit.speakingStyle}
    speakingStyle={form.state.speakingStyle}
  />
)

// Thinking on a person's own model maps only to the provider's reasoning
// effort — how hard the model thinks per turn — on that provider's own scale.
// It never implies a spend ceiling. A level's Thinking is relative to the
// level and sits under the level itself (`LevelNotes`).
export function useAgentModelFields(form: AgentConfigForm) {
  const { t } = useTranslation('agentPage')
  const personalPlan = form.state.provider === 'executor/chatgpt'
  // A tier is a model and the effort it runs at, so effort is a choice only on a person's own model.
  const ownModel = form.selectedModel !== null && !isTierOption(form.selectedModel)
  const efforts: { hint: string; label: string; value: AgentEffortValue }[] = [
    { hint: t('config.effortHints.none'), label: t('config.efforts.none'), value: 'none' },
    { hint: t('config.effortHints.low'), label: t('config.efforts.low'), value: 'low' },
    { hint: t('config.effortHints.medium'), label: t('config.efforts.medium'), value: 'medium' },
    { hint: t('config.effortHints.high'), label: t('config.efforts.high'), value: 'high' },
    { hint: t('config.effortHints.ultra'), label: t('config.efforts.ultra'), value: 'xhigh' },
    ...(personalPlan || form.state.effort === 'max'
      ? [{ hint: t('config.effortHints.max'), label: t('config.efforts.max'), value: 'max' as const }] : []),
  ]
  return { t, personalPlan, ownModel, efforts }
}

/** The catalogue can fail even with a full set of levels and a collapsed exact picker. */
export const AgentModelReadState = ({ form }: { form: AgentConfigForm }) => {
  const { t: setupT } = useTranslation('agentSetup')
  return form.unreadModels ? (
    <QueryState className="py-2" {...form.unreadModels} loadingLabel={setupT('capability.loading')}>
      {() => null}
    </QueryState>
  ) : null
}

export const AgentModelFields = ({
  agentId, form, includeModel = true, includeOptions = true, modelFieldId, readOnly,
}: FieldsProps & {
  agentId?: string
  /** False where the capability section already is the model field (`capabilityIsModelField`). */
  includeModel?: boolean
  /** False where effort, working context and voice are drawn elsewhere, folded under More options. */
  includeOptions?: boolean
  modelFieldId?: string
}) => {
  const { t, personalPlan, ownModel, efforts } = useAgentModelFields(form)
  return (
  <div className="grid gap-5">
    {includeModel ? <AgentModelField
      agentId={agentId}
      id={modelFieldId}
      disabled={readOnly && !form.modelOnly}
      error={form.modelOptionsError}
      loading={form.modelsLoading}
      model={form.state.model}
      needsReselect={form.localNeedsReselect}
      onSelect={form.onModelSelect}
      options={form.modelOptions}
      provider={form.state.provider}
      residency={form.tierResidency}
      selected={form.selectedModel}
      streaming={form.state.streamingField === 'model'}
      teamAgent={form.teamAgent}
      unconfirmed={form.unconfirmedModel}
      unreadLevels={form.unreadLevels}
    /> : null}
    {includeOptions ? <>
    <fieldset className="grid gap-5 border-0 p-0" disabled={readOnly}>
      {ownModel ? <FormField
        error={personalPlan && form.state.effort === 'none' ? t('config.personalEffortRequired') : undefined}
        help={t('config.effortHelp')}
        id="agent-reasoning-effort"
        label={t('config.effort')}
      >
        <Select
          onChange={(event) => form.edit.effort(event.target.value as AgentEffortValue)}
          value={form.state.effort}
        >
          {efforts.map((effort) => (
            <option disabled={personalPlan && effort.value === 'none'} key={effort.value} value={effort.value}>
              {`${effort.label} — ${effort.hint}`}
            </option>
          ))}
        </Select>
      </FormField> : null}
      <FormField id="agent-context-strategy" label={t('config.contextStrategy')} help={t('config.contextHelp')}>
        <Select
          value={form.state.contextStrategy}
          onChange={(event) => form.edit.contextStrategy(AgentContextStrategySchema.parse(event.target.value))}
        >
          <option value="standard">{t('config.contextStandard')}</option>
          <option value="agent_managed">{t('config.contextManaged')}</option>
        </Select>
      </FormField>
    </fieldset>
    <AgentVoiceField
      disabled={readOnly}
      onVoiceNameChange={form.edit.voiceName}
      voiceName={form.state.voiceName}
    />
    </> : null}
  </div>
  )
}

/**
 * The to-dos switch. Turning it on or off is an organisation owner's change
 * (the route's own `todosEnabled` gate), so anybody else sees it fixed with
 * who can change it. It saves as it is pressed, through its own write: the
 * agent's stored value is what it draws, and a refusal turns it back.
 */
export const AgentTodosSetting = ({
  agent,
  canManageTodos,
  readOnly,
}: { agent: AgentRecord; canManageTodos: boolean; readOnly: boolean }) => {
  const { t } = useTranslation('agentPage')
  const update = useUpdateAgent()
  // Keep the submitted value if the write succeeded but the detail read is still behind.
  const [pressed, setPressed] = useState<boolean | null>(null)
  useEffect(() => {
    if (pressed === agent.todosEnabled) setPressed(null)
  }, [agent.todosEnabled, pressed])
  const error = update.isError ? formErrorMessage(update.error, t('errors.saveFailed')) : null
  return (
    <SettingsRow
      description={(
        <>
          {t('config.todosHelp')}
          {!canManageTodos && !readOnly ? <span className="block">{t('config.todosOwnerOnly')}</span> : null}
          {error ? <span className="block text-[color:var(--danger-text)]" role="alert">{error}</span> : null}
        </>
      )}
      layout="compact-action"
      title={t('settings.todos')}
    >
      <Switch
        checked={pressed ?? agent.todosEnabled}
        disabled={!canManageTodos || readOnly || update.isPending}
        label={t('config.enableTodos')}
        onChange={(todosEnabled) => {
          setPressed(todosEnabled)
          update.mutate({ agentId: agent.id, todosEnabled }, { onError: () => setPressed(null) })
        }}
      />
    </SettingsRow>
  )
}
