import { useEffect, useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react'
import type { MentionInputHandle } from '../../shared/MentionInput'
import {
  composerAttachmentIdsMatch,
  storableComposerAttachments,
  type ComposerDraft,
} from './composer-draft'
import type { StagedAttachment } from './useComposerAttachments'

interface UseComposerDraftSyncParams {
  activeAttemptIdRef: MutableRefObject<string | null>
  draftRevision: number
  draftValue: ComposerDraft
  mentionRef: RefObject<MentionInputHandle | null>
  restoreStaged: (attachments: StagedAttachment[]) => void
  setDraft: Dispatch<SetStateAction<ComposerDraft>>
  stagedAttachments: StagedAttachment[]
}

/**
 * Mirrors external draft replacements (channel switches, reloads, clears) into
 * the uncontrolled MentionInput editor and staged attachments, and writes
 * finished uploads back into the draft so a reload re-stages them.
 */
export const useComposerDraftSync = ({
  activeAttemptIdRef,
  draftRevision,
  draftValue,
  mentionRef,
  restoreStaged,
  setDraft,
  stagedAttachments,
}: UseComposerDraftSyncParams) => {
  const restoringDraftAttachmentsRef = useRef(false)

  useEffect(() => {
    activeAttemptIdRef.current = draftValue.sendAttempt?.clientMessageId ?? null
    restoringDraftAttachmentsRef.current = true
    mentionRef.current?.setText(draftValue.text, draftValue.mentionRanges)
    restoreStaged(draftValue.attachments)
    // Reacting to the draft's own replacements only; `draftValue` is read at
    // that render and must not re-trigger this on a keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftRevision])

  useEffect(() => {
    const storable = storableComposerAttachments(stagedAttachments)
    if (restoringDraftAttachmentsRef.current) {
      if (!composerAttachmentIdsMatch(draftValue.attachments, storable)) return
      restoringDraftAttachmentsRef.current = false
    }
    // Hydration may already have replaced the ref behind this render.
    setDraft((current) =>
      current.sendAttempt || !composerAttachmentIdsMatch(current.attachments, draftValue.attachments)
      || composerAttachmentIdsMatch(current.attachments, storable)
        ? current
        : { ...current, attachments: storable })
  }, [draftRevision, draftValue.attachments, setDraft, stagedAttachments])
}
