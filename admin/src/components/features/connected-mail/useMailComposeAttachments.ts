import { useCallback } from 'react'
import { draftKey, useDraft, type UseDraftResult } from '../../../navigation/useDraft'
import { useDraftComposerAttachments } from '../channels/DraftComposerAttachments'
import { composerAttachmentIdsMatch } from '../channels/composer-draft'
import type { StagedAttachment } from '../channels/useComposerAttachments'
import { emptyDraft, providerDraftFiles, reviveMailComposeDraft, type MailComposeDraft } from './mail-compose-draft'

type FileSelection = {
  uploads: StagedAttachment[]
  known: string[]
  retained: string[]
}
const emptySelection: FileSelection = { uploads: [], known: [], retained: [] }
const fingerprints = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((entry): entry is string => typeof entry === 'string' && /^[a-f0-9]{64}$/.test(entry)) : []
const reviveSelection = (value: unknown): FileSelection | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  return {
    uploads: reviveMailComposeDraft({ ...emptyDraft, attachments: record.uploads })?.attachments ?? [],
    known: fingerprints(record.known), retained: fingerprints(record.retained),
  }
}

/** Existing provider content stays live. Persist only uploaded file references
 * and opaque selection fingerprints, never a copy of the provider's message. */
export const useMailComposeAttachments = ({ draft, gmailDraftId, principalScope, accountId, providerFiles }: {
  draft: UseDraftResult<MailComposeDraft>
  gmailDraftId?: string
  principalScope: string
  accountId: string
  providerFiles?: { filename: string; sizeBytes: number; fingerprint?: string }[]
}) => {
  const selection = useDraft(gmailDraftId
    ? draftKey('mail-files', `${principalScope}:${accountId}:${gmailDraftId}`) : null, {
    initial: emptySelection,
    isEmpty: (value) => !value.uploads.length && !value.known.length,
    revive: reviveSelection,
  })
  const live = providerDraftFiles(providerFiles ?? [])
  const selected = live.filter((file) => !selection.draft.known.includes(file.emailFileFingerprint!)
    || selection.draft.retained.includes(file.emailFileFingerprint!))
  const currentFiles = [...selected, ...selection.draft.uploads]
  const { setDraft: setComposeDraft } = draft
  const { setDraft: setSelection } = selection
  const liveFingerprints = live.map((file) => file.emailFileFingerprint!).join(',')
  const setFiles = useCallback((update: (current: { attachments?: StagedAttachment[] }) => {
    attachments?: StagedAttachment[]
  }) => {
    if (!gmailDraftId) {
      setComposeDraft((current) => {
        const next = update(current)
        return next === current ? current : { ...current, ...next }
      })
      return
    }
    setSelection((current) => {
      const liveRefs = liveFingerprints ? liveFingerprints.split(',') : []
      const currentSelected = providerDraftFiles(providerFiles ?? []).filter((file) =>
        !current.known.includes(file.emailFileFingerprint!) || current.retained.includes(file.emailFileFingerprint!))
      const next = update({ attachments: [...currentSelected, ...current.uploads] }).attachments ?? []
      const uploads = next.filter((file) => !file.emailFileFingerprint)
      const known = Array.from(new Set([...current.known, ...liveRefs]))
      const retained = next.flatMap((file) => file.emailFileFingerprint ? [file.emailFileFingerprint] : [])
      return composerAttachmentIdsMatch(current.uploads, uploads)
        && current.known.join(',') === known.join(',') && current.retained.join(',') === retained.join(',')
        ? current : { uploads, known, retained }
    })
  }, [gmailDraftId, liveFingerprints, providerFiles, setComposeDraft, setSelection])
  const files = useDraftComposerAttachments({
    draft: { attachments: gmailDraftId ? currentFiles : draft.draft.attachments },
    revision: gmailDraftId ? `${selection.revision}:${liveFingerprints}` : `compose:${draft.revision}`,
    setDraft: setFiles,
  })
  return { files, clearFileDraft: selection.clear }
}
