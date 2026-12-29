import { Link } from 'react-router-dom'
import { useTaskSetForm, type TaskSetFormProps } from './useTaskSetForm'
import { FormField } from '../../shared/FormField'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'
import { TaskSetSourceFields } from './TaskSetSourceFields'
import { TaskSetOutputFields } from './TaskSetOutputFields'
import { receiverChannels } from './receiver-channels'

/**
 * A batch job's work, processor, input, output and receiver. A new one is
 * made with its one button (`submitLabel`); an existing one saves as it
 * changes (`saveAsItChanges`, docs/standards/design-system.md → "Settings save
 * as they change"): a choice when it is made, typed words and the two
 * mappings when typing rests or the field is left. A job that does not hold
 * yet is not sent, and its rules are said by their fields until it does.
 */
export const TaskSetForm = (props: TaskSetFormProps) => {
  const { sourceLocked = false, receiverOnly = false, saveAsItChanges = false, submitLabel } = props
  const { t, draft, saveError, processors, agents, channels, selected, submit, writes, errorFor, refusal,
    type, patch, create } = useTaskSetForm(props)
  const conversationsFor = (agentId: string) => receiverChannels(channels.data,
    agents.data?.find((agent) => agent.id === agentId))
  const conversations = conversationsFor(draft.receiver?.agentId ?? '')
  const conversationId = conversations.some((channel) => channel.id === draft.receiver?.channelId)
    ? draft.receiver?.channelId : ''
  const fields = (
    <>
      {receiverOnly ? null : <>
        <Section title={t('form.work')}>
          <div className="grid gap-4">
            <FormField error={errorFor('name')} label={t('form.name')} required>
              <Input onChange={(event) => type({ name: event.target.value })} value={draft.name} />
            </FormField>
            <FormField error={errorFor('objective')} label={t('form.objective')} required>
              <Textarea onChange={(event) => type({ objective: event.target.value })} rows={3}
                value={draft.objective} />
            </FormField>
            <FormField error={errorFor('instructions')} help={t('form.instructionsHelp')}
              label={t('form.instructions')}>
              <Textarea onChange={(event) => type({ instructions: event.target.value })}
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
              <Link className="text-sm text-[color:var(--accent)] underline" to="/admin/computers">{t('form.localSetup')}</Link> : null}
            <FormField label={t('form.researchTools')}>
              <Select onChange={(event) => patch({ search: event.target.value as 'none' | 'processor' })} value={draft.search ?? 'none'}>
                <option value="none">{t('form.noResearch')}</option>
                <option value="processor">{t('form.configuredSearch')}</option>
              </Select>
            </FormField>
            <FormField error={errorFor('maxParallelRequests')} label={t('form.parallel')}
              help={t('form.parallelHelp')}>
              <Input max={32} min={1} onChange={(event) => type({ maxParallelRequests: Number(event.target.value) })}
                type="number" value={draft.maxParallelRequests ?? 1} />
            </FormField>
            <FormField error={errorFor('maxAttempts')} help={t('form.maxAttemptsHelp')} label={t('form.maxAttempts')}>
              <Input max={10} min={1} onChange={(event) => type({ maxAttempts: Number(event.target.value) })}
                type="number" value={draft.maxAttempts ?? 3} />
            </FormField>
          </div>
        </Section>
        <Section title={t('form.input')}>
          {sourceLocked ? <p className="text-sm text-[color:var(--tx2)]">{t('form.sourceLocked')}</p> : null}
          <fieldset disabled={sourceLocked}>
          <TaskSetSourceFields fieldsText={draft.sourceFieldsText}
            onFieldsTextChange={(sourceFieldsText) => type({ sourceFieldsText })}
            onChange={(source) => type({ source })} value={draft.source ?? null} />
          </fieldset>
          <FormError>{errorFor('source')}</FormError>
        </Section>
        <Section title={t('form.output')}>
          <TaskSetOutputFields columnsText={draft.resultColumnsText}
            onColumnsTextChange={(resultColumnsText) => type({ resultColumnsText })}
            onChange={(output) => type({ output })} source={draft.source} value={draft.output} />
          <FormError>{errorFor('output')}</FormError>
        </Section>
      </>}
      <Section title={t('form.receiverOptional')}>
        <div className="grid gap-4">
          {receiverOnly ? <p className="text-sm text-[color:var(--tx2)]">{t('form.receiverOnly')}</p> : null}
          <QueryState errorLabel={t('form.agentsError')} loadingLabel={t('form.agentsLoading')} query={agents}>
            {() => <FormField help={t('form.receiverHelp')} label={t('form.receiverAgent')}>
              <Select onChange={(event) => {
                const agentId = event.target.value
                // A conversation the newly chosen agent is not in is dropped with the old agent.
                const kept = conversationsFor(agentId).find((channel) => channel.id === draft.receiver?.channelId)
                patch({ receiver: agentId ? {
                  agentId, channelId: kept?.id ?? '', instructions: draft.receiver?.instructions ?? '',
                } : null })
              }} value={draft.receiver?.agentId ?? ''}>
                <option value="">{t('form.noReceiver')}</option>
                {(agents.data ?? []).map((agent) => <option key={agent.id} value={agent.id}>
                  {agent.name} · {agent.id.slice(0, 8)}
                </option>)}
              </Select>
            </FormField>}
          </QueryState>
          {draft.receiver ? <>
            <QueryState errorLabel={t('form.conversationsError')} loadingLabel={t('form.conversationsLoading')} query={channels}>
              {() => <FormField error={errorFor('receiver.channelId')} label={t('form.receiverConversation')} required
                help={conversations.length ? undefined : t('form.noEligibleConversation')}>
                <Select onChange={(event) => {
                  patch({ receiver: { ...draft.receiver!, channelId: event.target.value } })
                }}
                  value={conversationId}>
                  <option value="">{t('form.chooseConversation')}</option>
                  {conversations.map((channel) =>
                    <option key={channel.id} value={channel.id}>{channel.label}</option>)}
                </Select>
              </FormField>}
            </QueryState>
            <FormField error={errorFor('receiver.instructions')} label={t('form.receiverInstructions')} required>
              <Textarea onChange={(event) => {
                type({ receiver: { ...draft.receiver!, instructions: event.target.value } })
              }}
                rows={3} value={draft.receiver.instructions} />
            </FormField>
          </> : null}
          <FormError>{errorFor('receiver')}</FormError>
        </div>
      </Section>
    </>
  )
  return (
    <form className="grid gap-8" noValidate onBlur={saveAsItChanges ? writes.flush : undefined} onSubmit={(event) => {
      event.preventDefault()
      create()
    }}>
      {saveAsItChanges ? fields : (
        <fieldset className="grid min-w-0 gap-8" disabled={submit.isPending}>{fields}</fieldset>
      )}
      {saveAsItChanges ? (
        <SaveStatus error={refusal?.formError ?? null} onRetry={writes.retry} state={writes.state} />
      ) : (
        <>
          <FormError>{submit.formError ?? saveError}</FormError>
          <FormActions>
            <button className="admin-button admin-button-primary" disabled={submit.isPending} type="submit">
              {submit.isPending ? t('form.creating') : submitLabel}
            </button>
          </FormActions>
        </>
      )}
    </form>
  )
}
