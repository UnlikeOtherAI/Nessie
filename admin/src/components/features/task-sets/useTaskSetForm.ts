import { useTranslation } from 'react-i18next'
import { TaskSetCreateSchema, type TaskSetCreate, type TaskSetRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useDraft, draftKey } from '../../../hooks/useDraft'
import { useAgents } from '../../../facades/agents/hooks'
import { useChannels } from '../../../facades/channels/hooks'
import { useTaskSetProcessors } from '../../../facades/task-sets/hooks'
import { toFormErrors, useFormSubmit, type FormErrors } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'

export type FormDraft = TaskSetCreate & { resultColumnsText: string; sourceFieldsText: string }

/** The batch job a form's fields describe, read as the API takes it — the two mapping texts parsed. */
const toInput = (draft: FormDraft) => {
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
  return TaskSetCreateSchema.safeParse(input)
}

export type TaskSetFormProps = {
  sourceLocked?: boolean
  /** A finished job whose delivery is blocked: only its receiver can change. */
  receiverOnly?: boolean
  initial: TaskSetCreate
  identity: string
  onSave: (input: TaskSetCreate) => Promise<TaskSetRecord>
  /** A new job was created. */
  onSaved?: (set: TaskSetRecord) => void
  /** An existing job: there is no submit, each change is saved. */
  saveAsItChanges?: boolean
  /** A new job's one button. */
  submitLabel?: string
}

export function useTaskSetForm({ initial, identity, onSave, onSaved, saveAsItChanges = false }: TaskSetFormProps) {
  const { t } = useTranslation('taskSets')
  // Only a job that does not exist yet keeps a draft: an existing one is saved within a moment.
  const { draft, setDraft, clear, saveError } = useDraft<FormDraft>(
    draftKey('task-set', saveAsItChanges ? null : identity),
    { initial: {
      ...initial,
      sourceFieldsText: Object.entries(initial.source?.selection.fields ?? {})
        .map(([field, source]) => `${field} = ${source}`).join('\n'),
      resultColumnsText: initial.output.kind === 'spreadsheet'
        ? Object.entries(initial.output.fields).map(([column, field]) => `${column} = ${field}`).join('\n') : '',
    } },
  )
  const [validation, setValidation] = useState<Record<string, string>>({})
  const [refusal, setRefusal] = useState<FormErrors | null>(null)
  const processors = useTaskSetProcessors()
  const agents = useAgents({ scope: 'all' })
  const channels = useChannels({ enabled: Boolean(draft.receiver) })
  const submit = useFormSubmit(onSave)
  const writes = useAutosave<{ input: TaskSetCreate }>(({ input }) => onSave(input),
    (_patch, error) => setRefusal(toFormErrors(error)))
  const selected = processors.data?.find((option) => option.provider === draft.processor.provider
    && option.model === draft.processor.model
    && option.localInferenceBindingId === draft.processor.localInferenceBindingId
    && option.modelSubscriptionId === draft.processor.modelSubscriptionId)
  const errorFor = (field: string) => validation[field] ?? refusal?.fieldErrors[field] ?? submit.fieldErrors[field]
  const rulesOf = (parsed: ReturnType<typeof toInput>) => {
    const errors: Record<string, string> = {}
    if (parsed.success) return errors
    for (const issue of parsed.error.issues) {
      const [field, part] = issue.path
      if (typeof field !== 'string') continue
      // Provider and model are one choice. Receiver details have separate controls.
      const key = field === 'receiver' && (part === 'channelId' || part === 'instructions')
        ? `receiver.${part}` : field
      if (errors[key]) continue
      if (key === 'processor') errors[key] = t('form.processorRequired')
      else if (key === 'maxAttempts' || key === 'maxParallelRequests') {
        errors[key] = t('form.integerRange', { max: key === 'maxAttempts' ? 10 : 32 })
      } else if (issue.code === 'too_big' && issue.type === 'string') {
        errors[key] = t('form.tooLong', { max: issue.maximum })
      } else if (key === 'name') errors[key] = t('form.nameRequired')
      else if (key === 'objective') errors[key] = t('form.objectiveRequired')
      else if (key === 'receiver.channelId') errors[key] = t('form.chooseConversation')
      else if (key === 'receiver.instructions') errors[key] = t('form.receiverInstructionsRequired')
      else if (key === 'output' && part === 'spaceId') errors[key] = t('form.folderRequired')
      else errors[key] = t('form.checkField')
    }
    return errors
  }

  /** A change to the form; on an existing job it is saved now, or when typing rests (`typed`). */
  const patch = (values: Partial<FormDraft>, typed = false) => {
    const next = { ...draft, ...values }
    setDraft(next)
    if (!saveAsItChanges) {
      // Clear corrected errors without announcing new ones as the person types.
      if (Object.keys(validation).length) {
        const remaining = rulesOf(toInput(next))
        setValidation(Object.fromEntries(Object.entries(remaining).filter(([key]) => key in validation)))
      }
      return
    }
    const parsed = toInput(next)
    setValidation(rulesOf(parsed))
    if (!parsed.success) return
    setRefusal(null)
    if (typed) writes.saveAfterRest({ input: parsed.data })
    else writes.save({ input: parsed.data })
  }
  const type = (values: Partial<FormDraft>) => patch(values, true)

  const create = (next = draft) => {
    if (saveAsItChanges || submit.isPending) return
    const parsed = toInput(next)
    setValidation(rulesOf(parsed))
    if (!parsed.success) return
    void submit.submit(parsed.data).then((set) => {
      if (!set) return
      clear({ ...parsed.data, sourceFieldsText: next.sourceFieldsText, resultColumnsText: next.resultColumnsText })
      onSaved?.(set)
    })
  }
  return { t, draft, saveError, processors, agents, channels, selected, submit, writes, errorFor, refusal,
    type, patch, create }
}
