import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { TriggerFormState } from '../../../components/features/triggers/trigger-config'
import type { useTriggerEditor } from '../../../components/features/triggers/TriggerEditorDialog'
import type { AccountFrame } from './AccountSection'

export type Editor = ReturnType<typeof useTriggerEditor>
export type TriggerPanel = { frame: AccountFrame; editor: Editor; items: AdminItem[] }

export function changeTrigger(editor: Editor, patch: Partial<TriggerFormState>, typed = false) {
  editor.edit.touchNative(typed)
  editor.setForm(previous => ({ ...previous, ...patch }))
}

export function textField(id: string, label: string, value: string, change: (next: string) => void,
  options: { limit?: number; placeholder?: string; detail?: string; disabled?: boolean; required?: boolean;
    error?: string; kind?: 'area' | 'field' } = {}): AdminItem {
  return { id, kind: 'field', label, value, form: 'trigger-' + id, run: values => change(values[id] ?? ''), ...options }
}

export function pick<T extends string>(id: string, label: string, selected: string,
  options: readonly { value: T; label: string }[], choose: (key: T) => void, empty = ''): AdminItem {
  if (!options.length) return { id, label, kind: 'row', detail: empty }
  return { id, kind: 'select', selected, label, choices: options.map(({ value, label: name }) => ({
    id: value, label: name, run: () => choose(value),
  })) }
}
