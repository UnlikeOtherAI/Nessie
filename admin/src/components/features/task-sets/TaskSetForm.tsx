import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { TaskSetCreateSchema, type TaskSetCreate, type TaskSetRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useDraft, draftKey } from '../../../navigation/useDraft'
import { useAgents } from '../../../facades/agents/hooks'
import { useChannels } from '../../../facades/channels/hooks'
import { useTaskSetProcessors } from '../../../facades/task-sets/hooks'
import { useFormSubmit } from '../../../facades/forms/form-errors'
import { FormField } from '../../shared/FormField'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { TaskSetSourceFields } from './TaskSetSourceFields'
import { TaskSetOutputFields } from './TaskSetOutputFields'

export const TaskSetForm = ({ initial, identity, onSave, onSaved, submitLabel, sourceLocked = false }: {
  sourceLocked?: boolean
  initial: TaskSetCreate
  identity: string
  onSave: (input: TaskSetCreate) => Promise<TaskSetRecord>
  onSaved: (set: TaskSetRecord) => void
  submitLabel: string
}) => {
  const { t } = useTranslation('taskSets')
  const { draft, setDraft, clear, saveError } = useDraft(draftKey('task-set', identity), { initial: {
    ...initial,
    sourceFieldsText: Object.entries(initial.source?.selection.fields ?? {})
      .map(([field, source]) => `${field} = ${source}`).join('\n'),
    resultColumnsText: initial.output.kind === 'spreadsheet'
      ? Object.entries(initial.output.fields).map(([column, field]) => `${column} = ${field}`).join('\n') : '',
  } })
  const [validation, setValidation] = useState<Record<string, string>>({})
  const processors = useTaskSetProcessors()
  const agents = useAgents({ scope: 'all' })
  const channels = useChannels({ enabled: Boolean(draft.receiver) })
  const submit = useFormSubmit(onSave)
  const selected = processors.data?.find((option) => option.provider === draft.processor.provider
    && option.model === draft.processor.model
    && option.localInferenceBindingId === draft.processor.localInferenceBindingId
    && option.modelSubscriptionId === draft.processor.modelSubscriptionId)
  const patch = (values: Partial<TaskSetCreate>) => setDraft((current) => ({ ...current, ...values }))
  const errorFor = (field: string) => validation[field] ?? submit.fieldErrors[field]

  return (
    <form className="grid gap-8" onSubmit={(event) => {
      event.preventDefault()
      const { sourceFieldsText, resultColumnsText, ...input } = draft
      const fields = sourceFieldsText.split('\n').filter((line) => line.trim()).map((line) => {
        const separator = line.indexOf('=')
        const field = separator < 0 ? line.trim() : line.slice(0, separator).trim()
        const source = separator < 0 ? field : line.slice(separator + 1).trim()
        return [field, /^\d+$/.test(source) ? Number(source) : source]
      })
      if (input.source) input.source = { ...input.source, selection: { ...input.source.selection,
        fields: fields.length ? Object.fromEntries(fields) : undefined,
      } }
      if (input.output.kind === 'spreadsheet') input.output = { ...input.output,
        fields: Object.fromEntries(resultColumnsText.split('\n').filter((line) => line.trim()).map((line) => {
          const separator = line.indexOf('=')
          return separator < 0 ? [line.trim(), line.trim()]
            : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()]
        })),
      }
      const parsed = TaskSetCreateSchema.safeParse(input)
      if (!parsed.success) {
        setValidation(Object.fromEntries(Object.entries(parsed.error.flatten().fieldErrors)
          .map(([field, errors]) => [field, errors?.join(' ') ?? t('form.checkField')])))
        return
      }
      setValidation({})
      void submit.submit(parsed.data).then((set) => {
        if (!set) return
        clear({ ...parsed.data, sourceFieldsText, resultColumnsText })
        onSaved(set)
      })
    }}>
      <Section title={t('form.work')}>
        <div className="grid gap-4">
          <FormField error={errorFor('name')} label={t('form.name')} required>
            <Input onChange={(event) => patch({ name: event.target.value })} value={draft.name} />
          </FormField>
          <FormField error={errorFor('objective')} label={t('form.objective')} required>
            <Textarea onChange={(event) => patch({ objective: event.target.value })} rows={3} value={draft.objective} />
          </FormField>
          <FormField error={errorFor('instructions')} help={t('form.instructionsHelp')}
            label={t('form.instructions')}>
            <Textarea onChange={(event) => patch({ instructions: event.target.value })}
              rows={4} value={draft.instructions} />
          </FormField>
        </div>
      </Section>
      <Section title={t('form.processor')}>
        <div className="grid gap-4">
          <QueryState errorLabel={t('form.processorsError')} loadingLabel={t('form.processorsLoading')} query={processors}>
            {() => <FormField error={errorFor('processor')} help={t('form.processorHelp')}
              label={t('form.processorModel')} required>
              <Select onChange={(event) => {
                const option = processors.data?.find((item) => item.id === event.target.value)
                if (!option) return
                patch({ processor: {
                  provider: option.provider, model: option.model,
                  modelSubscriptionId: option.modelSubscriptionId,
                  localInferenceBindingId: option.localInferenceBindingId,
                } })
              }} value={selected?.id ?? ''}>
                <option value="">{t('form.chooseProcessor')}</option>
                {(processors.data ?? []).map((option) => <option
                  disabled={Boolean(option.setupUrl) && !option.localInferenceBindingId}
                  key={option.id} value={option.id}>
                  {option.label}{option.resourceLabel ? ` · ${option.resourceLabel}` : ''}{option.available ? '' : ` · ${t('form.unavailable')}`}
                </option>)}
              </Select>
            </FormField>}
          </QueryState>
          {selected?.reason ? <p className="text-sm text-[color:var(--tx2)]">{selected.reason}</p> : null}
          {(processors.data ?? []).some((option) => option.source === 'local' && option.setupUrl) ?
            <Link className="text-sm text-[color:var(--accent)] underline" to="/agents/executors">{t('form.localSetup')}</Link> : null}
          <FormField label={t('form.researchTools')}>
            <Select onChange={(event) => patch({ search: event.target.value as 'none' | 'processor' })} value={draft.search ?? 'none'}>
              <option value="none">{t('form.noResearch')}</option>
              <option value="processor">{t('form.configuredSearch')}</option>
            </Select>
          </FormField>
          <FormField error={errorFor('maxParallelRequests')} label={t('form.parallel')}
            help={t('form.parallelHelp')}>
            <Input max={32} min={1} onChange={(event) => patch({ maxParallelRequests: Number(event.target.value) })}
              type="number" value={draft.maxParallelRequests ?? 1} />
          </FormField>
          <FormField help={t('form.maxAttemptsHelp')} label={t('form.maxAttempts')}>
            <Input max={10} min={1} onChange={(event) => patch({ maxAttempts: Number(event.target.value) })}
              type="number" value={draft.maxAttempts ?? 3} />
          </FormField>
        </div>
      </Section>
      <Section title={t('form.input')}>
        {sourceLocked ? <p className="text-sm text-[color:var(--tx2)]">{t('form.sourceLocked')}</p> : null}
        <fieldset disabled={sourceLocked}>
        <TaskSetSourceFields fieldsText={draft.sourceFieldsText}
          onFieldsTextChange={(sourceFieldsText) => setDraft({ ...draft, sourceFieldsText })}
          onChange={(source) => patch({ source })} value={draft.source ?? null} />
        </fieldset>
        <FormError>{errorFor('source')}</FormError>
      </Section>
      <Section title={t('form.output')}>
        <TaskSetOutputFields columnsText={draft.resultColumnsText}
          onColumnsTextChange={(resultColumnsText) => setDraft({ ...draft, resultColumnsText })}
          onChange={(output) => patch({ output })} value={draft.output} />
        <FormError>{errorFor('output')}</FormError>
      </Section>
      <Section title={t('form.receiverOptional')}>
        <div className="grid gap-4">
          <QueryState errorLabel={t('form.agentsError')} loadingLabel={t('form.agentsLoading')} query={agents}>
            {() => <FormField help={t('form.receiverHelp')} label={t('form.receiverAgent')}>
              <Select onChange={(event) => patch({ receiver: event.target.value ? {
                agentId: event.target.value, channelId: draft.receiver?.channelId ?? '',
                instructions: draft.receiver?.instructions ?? '',
              } : null })} value={draft.receiver?.agentId ?? ''}>
                <option value="">{t('form.noReceiver')}</option>
                {(agents.data ?? []).map((agent) => <option key={agent.id} value={agent.id}>
                  {agent.name} · {agent.id.slice(0, 8)}
                </option>)}
              </Select>
            </FormField>}
          </QueryState>
          {draft.receiver ? <>
            <QueryState errorLabel={t('form.conversationsError')} loadingLabel={t('form.conversationsLoading')} query={channels}>
              {() => <FormField label={t('form.receiverConversation')} required>
                <Select onChange={(event) => {
                  patch({ receiver: { ...draft.receiver!, channelId: event.target.value } })
                }}
                  value={draft.receiver?.channelId ?? ''}>
                  <option value="">{t('form.chooseConversation')}</option>
                  {(channels.data ?? []).map((channel) =>
                    <option key={channel.id} value={channel.id}>{channel.label}</option>)}
                </Select>
              </FormField>}
            </QueryState>
            <FormField label={t('form.receiverInstructions')} required>
              <Textarea onChange={(event) => {
                patch({ receiver: { ...draft.receiver!, instructions: event.target.value } })
              }}
                rows={3} value={draft.receiver.instructions} />
            </FormField>
          </> : null}
          <FormError>{errorFor('receiver')}</FormError>
        </div>
      </Section>
      <FormError>{submit.formError ?? saveError}</FormError>
      <FormActions>
        <button className="admin-button admin-button-primary" disabled={submit.isPending} type="submit">
          {submit.isPending ? t('item.saving') : submitLabel}
        </button>
      </FormActions>
    </form>
  )
}
