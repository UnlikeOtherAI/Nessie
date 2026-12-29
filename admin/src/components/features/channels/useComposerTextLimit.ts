import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import { useCallback, useState, type RefObject } from 'react'
import type { MentionInputHandle } from '../../shared/MentionInput'
import type { OversizePasteDialogProps } from '../../shared/OversizePasteDialog'
import { draftText } from './composer-mention-draft'

export type OversizeSource = { text: string; fromEditor: boolean }

/** A rejected paste never entered the editor. An overlong submission already did. */
export const useComposerTextLimit = (
  editor: RefObject<MentionInputHandle | null>,
  message: string,
  setMessage: (value: string) => void,
) => {
  const [oversize, setOversize] = useState<OversizeSource | null>(null)
  const setOversizePaste = useCallback((text: string | null, fromEditor = false) => {
    setOversize(text === null ? null : { text, fromEditor })
  }, [])
  const oversizeDialog: OversizePasteDialogProps = {
    limit: CHAT_MESSAGE_MAX_CHARS,
    existingLength: oversize?.fromEditor ? 0 : message.length,
    open: oversize !== null,
    pastedText: oversize?.text ?? '',
    onCancel: () => setOversize(null),
    onInsertTrimmed: (trimmed) => {
      setOversize(null)
      if (oversize?.fromEditor) {
        editor.current?.setText(trimmed, draftText(trimmed, editor.current).mentionRanges)
        // setText restores editor state without firing a user edit.
        setMessage(trimmed)
      } else {
        editor.current?.insertText(trimmed)
      }
    },
  }
  return { oversize, oversizeDialog, setOversizePaste }
}
