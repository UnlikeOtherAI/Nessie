import { useEffect, useRef } from 'react'
import { Paperclip } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointProvider } from '@nessie/schemas'

import { composerAttachmentIdsMatch, storableComposerAttachments } from '../channels/composer-draft'
import { useComposerAttachments, type ComposerAttachments } from '../channels/useComposerAttachments'
import type { ReplyDraft } from './reply-draft-state'

/**
 * Which channels send a person's files: email as MIME attachments, a
 * Facebook Page by Meta's attachment upload. Instagram and SMS take a file
 * only by a public link, which Nessie does not mint, so they offer no
 * paperclip at all (docs/standards/clients-meta-channels.md → "Sending").
 */
export const providerSendsFiles = (provider: CommsEndpointProvider | undefined): boolean =>
  provider === 'email' || provider === 'facebook'

/**
 * The reply's staged files: the chat composer's own upload path
 * (`useComposerAttachments`, `POST /api/uploads`), kept in the reply draft so
 * finished uploads survive leaving the conversation, as the words do.
 */
export const useCommsReplyFiles = (draft: {
  draft: ReplyDraft
  revision: number
  setDraft: (update: (current: ReplyDraft) => ReplyDraft) => void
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
export const CommsAttachButton = ({ disabled, files }: { disabled: boolean; files: ComposerAttachments }) => {
  const { t } = useTranslation('comms')
  const input = useRef<HTMLInputElement | null>(null)
  return (
    <>
      <button
        aria-label={t('composer.attachFiles')}
        className="comms-icon-button"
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
        data-testid="comms-reply-file-input"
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
