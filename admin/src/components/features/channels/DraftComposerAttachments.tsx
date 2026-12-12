import { useEffect, useRef } from 'react'
import { Paperclip } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { composerAttachmentIdsMatch, storableComposerAttachments } from './composer-draft'
import { useComposerAttachments, type ComposerAttachments } from './useComposerAttachments'
import type { StagedAttachment } from './useComposerAttachments'

/**
 * The reply's staged files: the chat composer's own upload path
 * (`useComposerAttachments`, `POST /api/v1/knowledge/uploads`), kept in the reply draft so
 * finished uploads survive leaving the conversation, as the words do.
 */
export const useDraftComposerAttachments = <T extends { attachments?: StagedAttachment[] }>(draft: {
  draft: T
  revision: number | string
  setDraft: (update: (current: T) => T) => void
}): ComposerAttachments => {
  const files = useComposerAttachments()
  const { restoreStaged } = files
  const { setDraft } = draft
  const restoring = useRef(false)
  const stored = draft.draft.attachments
  useEffect(() => {
    restoring.current = true
    restoreStaged(stored ?? [])
    // Restore only when the draft hook replaces the draft, never after a keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.revision, restoreStaged])
  useEffect(() => {
    if (restoring.current) {
      restoring.current = false
      return
    }
    const storable = storableComposerAttachments(files.staged)
    setDraft((current) => composerAttachmentIdsMatch(current.attachments ?? [], storable)
      ? current : { ...current, attachments: storable })
  }, [files.staged, setDraft])
  return files
}

/** The paperclip: picks files for the reply; the strip under the editor shows them. */
export const ComposerAttachButton = ({ disabled, files, testId = 'comms-reply-file-input' }: {
  disabled: boolean; files: ComposerAttachments; testId?: string
}) => {
  const { t } = useTranslation('comms')
  const input = useRef<HTMLInputElement | null>(null)
  return (
    <>
      <button
        aria-label={t('composer.attachFiles')}
        className="comms-icon-button composer-file-control"
        disabled={disabled}
        onClick={() => input.current?.click()}
        title={t('composer.attachFiles')}
        type="button"
      >
        <Paperclip aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
      </button>
      <input
        aria-hidden="true"
        className="hidden"
        data-testid={testId}
        multiple
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (picked.length > 0) files.addFiles(picked)
        }}
        ref={input}
        tabIndex={-1}
        type="file"
      />
    </>
  )
}
