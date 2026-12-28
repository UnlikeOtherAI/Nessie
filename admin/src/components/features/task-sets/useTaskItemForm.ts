import { useTranslation } from 'react-i18next'
import { useMemo, useRef, useState } from 'react'
import type { TaskSetItemRecord, TaskSetItemUpdate } from '@nessie/schemas'
import { draftKey } from '../../../hooks/useDraft'
import { useBatchDraft } from './useBatchDraft'
import { useAddTaskSetItem, useUpdateTaskSetItem } from '../../../facades/task-sets/hooks'
import { taskSetKeys } from '../../../facades/task-sets/keys'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { formErrorMessage, useFormSubmit } from '../../../facades/forms/form-errors'
import { useBatchAutosave } from './useBatchAutosave'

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

export type TaskItemProps = {
  setId: string
  item?: TaskSetItemRecord
  /** A new item was added. */
  onSaved: () => void
  /** The surrounding Add item dialog owns dismissal. */
  onSubmitting?: (pending: boolean) => void
}

export function useTaskItemForm({ setId, item, onSaved, onSubmitting }: TaskItemProps) {
  const { t } = useTranslation('taskSets')
  const add = useAddTaskSetItem(setId)
  const { mutateAsync: updateItem } = useUpdateTaskSetItem(setId, item?.id ?? '')
  const initial = useMemo<ItemDraft>(() => ({
    clientKey: crypto.randomUUID(), prompt: item?.prompt ?? '', dependencies: item?.dependencies ?? [],
    inputType: item?.input != null && typeof item.input !== 'string' ? 'json' : 'text',
    inputText: typeof item?.input === 'string' ? item.input : item?.input != null ? JSON.stringify(item.input, null, 2) : '',
  }), [item?.prompt, item?.dependencies, item?.input])
  // Only an item that does not exist yet keeps a draft: an existing one is saved within a moment.
  const { draft, setDraft, accept } = useBatchDraft(draftKey('task-set-item', item ? null : `${setId}:new`), initial)
  const [attempted, setAttempted] = useState(false)
  const preceding = usePagedList<TaskSetItemRecord>({ preferenceKey: 'task-set-prerequisites',
    path: `/api/v1/tasks/task-sets/${setId}/items`, queryKey: taskSetKeys.items(setId), paramPrefix: 'prerequisites-',
  })
  const submit = useFormSubmit(async (values: ItemDraft) => add.mutateAsync({
    clientKey: values.clientKey, dependencies: values.dependencies, input: inputOf(values), prompt: values.prompt,
  }))
  // Only changed fields travel with a save. Keep them through invalid edits
  // and failed requests until the current snapshot is acknowledged.
  const held = useRef<Partial<ItemDraft>>({})
  const writes = useBatchAutosave<TaskSetItemUpdate>(patch => updateItem(patch), () => { held.current = {} })
  const failure = writes.error ? formErrorMessage(writes.error, t('item.updateError')) : null
  const jsonInvalid = inputOf(draft) === undefined
  /** A change; on an existing item it is saved now, or when typing rests (`typed`). */
  const change = (values: Partial<ItemDraft>, typed = false) => {
    const next = { ...draft, ...values }
    setDraft(next)
    if (!item) return
    Object.assign(held.current, values)
    const input = inputOf(next)
    if (!next.prompt.trim() || input === undefined) return writes.replace(null, typed)
    const patch: TaskSetItemUpdate = {}
    const changed = held.current
    if (changed.prompt !== undefined) patch.prompt = next.prompt
    if (changed.dependencies !== undefined) patch.dependencies = next.dependencies
    if (changed.inputType !== undefined || changed.inputText !== undefined) patch.input = input
    writes.replace(patch, typed)
  }
  const create = (next = draft) => {
    if (item || inputOf(next) === undefined || submit.isPending) return
    if (!next.prompt.trim()) {
      setAttempted(true)
      return
    }
    onSubmitting?.(true)
    void submit.submit(next).then((saved) => {
      onSubmitting?.(false)
      if (saved && accept(next, { ...initial, clientKey: crypto.randomUUID() })) onSaved()
    })
  }
  const promptError = submit.fieldErrors.prompt ?? (!draft.prompt.trim()
    ? item ? t('item.instructionsRequired') : attempted ? t('item.addInstructionsRequired') : undefined
    : undefined)
  const updatePrompt = (prompt: string) => {
    if (prompt.trim()) {
      setAttempted(false)
      submit.reset()
    }
    change({ prompt }, true)
  }
  return { t, draft, writes, failure, preceding, submit, jsonInvalid, change, create, promptError, updatePrompt }
}
