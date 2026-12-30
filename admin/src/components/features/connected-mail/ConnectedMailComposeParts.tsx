import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailMessage } from '@nessie/schemas'
import { formatBytes } from '../../../lib/upload-xhr'
import { Icon } from '../../primitives/icons'
import { ComposerAttachments } from '../channels/ComposerAttachments'
import { ComposerAttachButton } from '../channels/DraftComposerAttachments'
import { AttachFromDocumentsDialog } from './AttachFromDocumentsDialog'
import type { MailComposeDraft } from './mail-compose-draft'
import { type useMailComposeAttachments } from './useMailComposeAttachments'

type ComposeFiles = ReturnType<typeof useMailComposeAttachments>['files']

export const ConnectedMailComposeAttachments = ({
  attachedDocuments,
  composerLocked,
  files,
  forwardedFiles,
  onUpdateDraft,
}: {
  attachedDocuments: NonNullable<MailComposeDraft['attachedDocuments']>
  composerLocked: boolean
  files: ComposeFiles
  forwardedFiles: NonNullable<MailComposeDraft['forwardedAttachments']>
  onUpdateDraft: (updater: (current: MailComposeDraft) => MailComposeDraft) => void
}) => {
  const { t } = useTranslation('mailConnections')
  return (
    <div className="grid gap-2">
      <ComposerAttachments attachments={files} disabled={composerLocked} />
      {attachedDocuments.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" data-testid="attached-nessie-documents">
          {attachedDocuments.map((doc) => (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--sep)] bg-[color:var(--surface)] px-2.5 py-1 text-xs text-[color:var(--tx)]"
              key={doc.id}
            >
              <Icon name="fileText" size="xs" />
              <span className="max-w-[14rem] truncate">{doc.title}</span>
              {!composerLocked ? (
                <button
                  aria-label={t('compose.removeAttachedDocument', { title: doc.title })}
                  className="text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                  onClick={() =>
                    onUpdateDraft((current) => ({
                      ...current,
                      attachedDocuments: (current.attachedDocuments ?? []).filter((d) => d.id !== doc.id),
                    }))
                  }
                  type="button"
                >
                  <Icon name="x" size="xs" />
                </button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
      {forwardedFiles.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" data-testid="forwarded-mail-attachments">
          {forwardedFiles.map((file) => (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--sep)] bg-[color:var(--panel)] px-2.5 py-1 text-xs text-[color:var(--tx)]"
              key={`${file.messageId}:${file.attachmentIndex}`}
            >
              <Icon name="paperclip" size="xs" />
              <span className="max-w-[14rem] truncate">{file.filename}</span>
              <span className="text-[color:var(--tx3)]">{formatBytes(file.sizeBytes)}</span>
              {!composerLocked ? (
                <button
                  aria-label={t('compose.removeForwardedAttachment', { filename: file.filename })}
                  className="text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                  onClick={() =>
                    onUpdateDraft((current) => ({
                      ...current,
                      forwardedAttachments: (current.forwardedAttachments ?? []).filter(
                        (entry) =>
                          entry.messageId !== file.messageId
                          || entry.attachmentIndex !== file.attachmentIndex,
                      ),
                    }))
                  }
                  type="button"
                >
                  <Icon name="x" size="xs" />
                </button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export const ConnectedMailComposeFooter = ({
  attachDocsOpen,
  autosaveStatus,
  canSend,
  composerLocked,
  error,
  existingDocIds,
  files,
  gmailActionStatusIsError,
  mailboxDeliveryUnknown,
  mediaBlocked,
  onAttachDocument,
  onCloseAttachDocs,
  onOpenAttachDocs,
  onOpenSettings,
  onRefetchGmailAction,
  onStartNewGmailDraft,
  recreateGmailDraft,
  replyTo,
  sendPending,
  toastPortal,
}: {
  attachDocsOpen: boolean
  autosaveStatus: 'idle' | 'saving' | 'saved'
  canSend: boolean
  composerLocked: boolean
  error: string | null
  existingDocIds: Set<string>
  files: ComposeFiles
  gmailActionStatusIsError: boolean
  mailboxDeliveryUnknown: boolean
  mediaBlocked: boolean
  onAttachDocument: (doc: { id: string; spaceId: string; title: string }) => void
  onCloseAttachDocs: () => void
  onOpenAttachDocs: () => void
  onOpenSettings?: () => void
  onRefetchGmailAction: () => void
  onStartNewGmailDraft: () => void
  recreateGmailDraft: boolean
  replyTo?: ConnectedMailMessage
  sendPending: boolean
  toastPortal: ReactNode
}) => {
  const { t } = useTranslation('mailConnections')
  const errorLine = useRef<HTMLParagraphElement>(null)
  // A held email is refused seconds after Send, when the editor has just grown its tools back and pushed this line out.
  useEffect(() => {
    if (error && !composerLocked) errorLine.current?.scrollIntoView?.({ block: 'nearest' })
  }, [composerLocked, error])
  return (
    <>
      {replyTo ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {t('compose.replyingTo', { sender: replyTo.from ?? t('compose.thisMessage') })}
        </p>
      ) : null}
      {gmailActionStatusIsError ? (
        <p aria-live="polite" className="text-sm text-[color:var(--danger)]" data-testid="gmail-action-status-error">
          {t('compose.deliveryCheck')}{' '}
          <button className="font-semibold text-[color:var(--accent)]" onClick={onRefetchGmailAction} type="button">
            {t('compose.retry')}
          </button>
        </p>
      ) : null}
      {mailboxDeliveryUnknown ? (
        <p aria-live="polite" className="text-sm text-[color:var(--danger)]" data-testid="mailbox-delivery-unknown">
          {t('compose.deliveryUnknown')}
        </p>
      ) : null}
      {error ? (
        <p aria-live="polite" className="scroll-my-4 text-sm text-[color:var(--danger)]" ref={errorLine}>{error}</p>
      ) : null}
      {recreateGmailDraft ? (
        <button className="admin-button admin-button-secondary" onClick={onStartNewGmailDraft} type="button">
          {t('compose.newGmailDraft')}
        </button>
      ) : null}
      {!canSend ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('compose.cannotSend')}{' '}
          {onOpenSettings ? (
            <button className="font-semibold text-[color:var(--accent)]" onClick={onOpenSettings} type="button">
              {t('mail.openSettings')}
            </button>
          ) : t('compose.checkSettings')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <ComposerAttachButton disabled={composerLocked} files={files} testId="mail-compose-file-input" />
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={composerLocked || existingDocIds.size >= 10}
          onClick={onOpenAttachDocs}
          type="button"
        >
          <Icon name="fileText" size="sm" />
          <span>{t('compose.attachFromDocuments')}</span>
        </button>
        <button
          className="admin-button admin-button-primary"
          disabled={composerLocked || mediaBlocked
            || files.isUploading || files.staged.some((file) => file.status === 'error')}
          type="submit"
        >
          {sendPending ? t('compose.sending') : t('compose.send')}
        </button>
        {autosaveStatus !== 'idle' ? (
          <span className="ml-auto text-xs text-[color:var(--tx3)]">
            {autosaveStatus === 'saving' ? t('compose.savingDraft') : t('compose.draftSaved')}
          </span>
        ) : null}
      </div>

      <AttachFromDocumentsDialog
        existingDocumentIds={existingDocIds}
        onAttach={onAttachDocument}
        onClose={onCloseAttachDocs}
        open={attachDocsOpen}
      />

      {toastPortal}
    </>
  )
}
