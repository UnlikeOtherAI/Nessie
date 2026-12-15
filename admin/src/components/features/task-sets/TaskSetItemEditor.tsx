import { useTranslation } from 'react-i18next'
import { useMemo, useRef, useState } from 'react'
import type { TaskSetItemRecord, TaskSetItemUpdate } from '@nessie/schemas'
import { useDraft, draftKey } from '../../../hooks/useDraft'
import { useAddTaskSetItem, useUpdateTaskSetItem } from '../../../facades/task-sets/hooks'
import { taskSetKeys } from '../../../facades/task-sets/keys'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { formErrorMessage, useFormSubmit } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { FormField } from '../../shared/FormField'
import { Select, Textarea } from '../../shared/FormControls'
import { FormActions, FormError } from '../../shared/FormActions'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'

type ItemDraft = { clientKey: string; dependencies: string[]; inputText: string; inputType: string; prompt: string }

/** The item's input as the API takes it, or `undefined` while JSON input does not parse yet. */
const inputOf = (values: ItemDraft): unknown => {
  if (values.inputType !== 'json' || !values.inputText.trim()) return values.inputText
  try {
    return JSON.parse(values.inputText) as unknown
  } catch {
    return undefined
  }
}

/**
 * One item of a batch job. A new item is added with its one button; an
 * existing one saves as it changes: its instructions and input when typing
 * rests or the field is left, its input type and prerequisites when they are
 * picked. Empty instructions, or JSON that does not parse yet, are held with
 * their rule shown, and sent once they hold.
 */
export const TaskSetItemEditor = ({ setId, item, onSaved }: {
  setId: string
  item?: TaskSetItemRecord
  /** A new item was added. */
  onSaved: () => void
}) => {
  const { t } = useTranslation('taskSets')
  const add = useAddTaskSetItem(setId)
  const { mutateAsync: updateItem } = useUpdateTaskSetItem(setId, item?.id ?? '')
  const initial = useMemo<ItemDraft>(() => ({
    clientKey: crypto.randomUUID(), prompt: item?.prompt ?? '', dependencies: item?.dependencies ?? [],
    inputType: item?.input != null && typeof item.input !== 'string' ? 'json' : 'text',
    inputText: typeof item?.input === 'string' ? item.input : item?.input != null ? JSON.stringify(item.input, null, 2) : '',
  }), [item?.prompt, item?.dependencies, item?.input])
  // Only an item that does not exist yet keeps a draft: an existing one is saved within a moment.
  const { draft, setDraft, clear } = useDraft(draftKey('task-set-item', item ? null : `${setId}:new`), { initial })
  const [failure, setFailure] = useState<string | null>(null)
  const [attempted, setAttempted] = useState(false)
  const preceding = usePagedList<TaskSetItemRecord>({ preferenceKey: 'task-set-prerequisites',
    path: `/api/v1/tasks/task-sets/${setId}/items`, queryKey: taskSetKeys.items(setId), paramPrefix: 'prerequisites-',
  })
  const submit = useFormSubmit(async (values: ItemDraft) => add.mutateAsync({
    clientKey: values.clientKey, dependencies: values.dependencies, input: inputOf(values), prompt: values.prompt,
  }))
  const writes = useAutosave<TaskSetItemUpdate>(
    (patch) => updateItem(patch),
    (_patch, error) => setFailure(formErrorMessage(error, t('item.updateError'))),
  )
  const held = useRef<Partial<ItemDraft>>({})
  const jsonInvalid = inputOf(draft) === undefined
  /** A change; on an existing item it is saved now, or when typing rests (`typed`). */
  const change = (values: Partial<ItemDraft>, typed = false) => {
    const next = { ...draft, ...values }
    setDraft(next)
    if (!item) return
    Object.assign(held.current, values)
    if (!next.prompt.trim() || inputOf(next) === undefined) return
    setFailure(null)
    const patch: TaskSetItemUpdate = {}
    const changed = held.current
    held.current = {}
    if (changed.prompt !== undefined) patch.prompt = next.prompt
    if (changed.dependencies !== undefined) patch.dependencies = next.dependencies
    if (changed.inputType !== undefined || changed.inputText !== undefined) patch.input = inputOf(next)
    if (typed) writes.saveAfterRest(patch)
    else {
      writes.flush()
      writes.save(patch)
    }
  }
  return (
    <form className="grid gap-4" noValidate onBlur={item ? writes.flush : undefined} onSubmit={(event) => {
      event.preventDefault()
      if (item || jsonInvalid) return
      if (!draft.prompt.trim()) {
        setAttempted(true)
        return
      }
      void submit.submit(draft).then((saved) => {
        if (!saved) return
        clear({ ...initial, clientKey: crypto.randomUUID() })
        onSaved()
      })
    }}>
      <FormField error={submit.fieldErrors.prompt ?? (!draft.prompt.trim()
        ? item ? t('item.instructionsRequired') : attempted ? t('item.addInstructionsRequired') : undefined
        : undefined)}
        label={t('item.instructions')} required>
        <Textarea onChange={(event) => {
          if (event.target.value.trim()) {
            setAttempted(false)
            submit.reset()
          }
          change({ prompt: event.target.value }, true)
        }}
          rows={4} value={draft.prompt} />
      </FormField>
      <FormField label={t('item.inputType')}>
        <Select onChange={(event) => change({ inputType: event.target.value })} value={draft.inputType}>
          <option value="text">{t('item.text')}</option><option value="json">{t('item.json')}</option>
        </Select>
      </FormField>
      <FormField error={submit.fieldErrors.input ?? (jsonInvalid ? t('item.jsonInvalid') : undefined)}
        label={t('item.inputData')}>
        <Textarea onChange={(event) => change({ inputText: event.target.value }, true)}
          rows={5} value={draft.inputText} />
      </FormField>
      <QueryState errorLabel={t('item.earlierError')} loadingLabel={t('item.earlierLoading')} query={preceding.query}>
        {() => <>
          <FormField error={submit.fieldErrors.dependencies} help={t('item.dependencyHelp')}
            label={t('item.addPrerequisite')}>
            <Select onChange={(event) => {
              if (!event.target.value) return
              change({ dependencies: [...new Set([...draft.dependencies, event.target.value])] })
            }} value="">
              <option value="">{t('item.chooseEarlier')}</option>
              {preceding.items.filter((candidate) => !item || candidate.sequence < item.sequence).map((candidate) =>
                <option disabled={draft.dependencies.includes(candidate.id)} key={candidate.id} value={candidate.id}>
                  {t('item.itemSequence', { sequence: candidate.sequence, content: candidate.sourceLocator ?? candidate.prompt.slice(0, 80) })}
                </option>,
              )}
            </Select>
          </FormField>
          <PaginationFooter {...preceding} />
        </>}
      </QueryState>
      {draft.dependencies.length ? <ul className="grid gap-2" aria-label={t('item.selectedPrerequisites')}>
        {draft.dependencies.map((id) => <li className="flex items-center justify-between gap-3" key={id}>
          <span className="text-sm">{preceding.items.find((candidate) => candidate.id === id)?.prompt || t('item.itemId', { id: id.slice(0, 8) })}</span>
          <button aria-label={t('item.removePrerequisite', { id: id.slice(0, 8) })} className="admin-button admin-button-secondary"
            onClick={() => change({ dependencies: draft.dependencies.filter((entry) => entry !== id) })} type="button">{t('item.remove')}</button>
        </li>)}
      </ul> : null}
      {item ? <SaveStatus error={failure} onRetry={writes.retry} state={writes.state} /> : <>
        <FormError>{submit.formError}</FormError>
        <FormActions>
          <button className="admin-button admin-button-primary" disabled={submit.isPending || jsonInvalid} type="submit">
            {submit.isPending ? t('item.adding') : t('item.add')}
          </button>
        </FormActions>
      </>}
    </form>
  )
}
