import { useTranslation } from 'react-i18next'
import { useMemo, useRef, useState } from 'react'
import type { TaskSetItemRecord, TaskSetItemUpdate } from '@nessie/schemas'
import { useDraft, draftKey } from '../../../hooks/useDraft'
import { useAddTaskSetItem, useUpdateTaskSetItem } from '../../../facades/task-sets/hooks'
import { taskSetKeys } from '../../../facades/task-sets/keys'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { formErrorMessage, useFormSubmit } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'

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
}

export function useTaskItemForm({ setId, item, onSaved }: TaskItemProps) {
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
  const create = (next = draft) => {
    if (item || inputOf(next) === undefined || submit.isPending) return
    if (!next.prompt.trim()) {
      setAttempted(true)
      return
    }
    void submit.submit(next).then((saved) => {
      if (!saved) return
      clear({ ...initial, clientKey: crypto.randomUUID() })
      onSaved()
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
