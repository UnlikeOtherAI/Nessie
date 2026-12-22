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
