import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { ConnectedMailAttachment } from '@nessie/schemas'
import { useChannels } from '../../../facades/channels/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  type MailAddress,
  useCreateTicketFromMail,
  useSendMailAttachmentToFinance,
  useShareMailInChannel,
} from '../../../facades/mail/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { Checkbox } from '../../primitives/Checkbox'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'

export type FinanceBridgeTarget = {
  attachmentIndex: number
  attachments: ReadonlyArray<ConnectedMailAttachment>
  messageId: string
  threadId: string
}

const isFinanceSupportedMime = (contentType: string): boolean => {
  const lower = contentType.toLowerCase()
  return lower === 'application/pdf' || lower.startsWith('image/')
}

export const CreateTicketFromMailDialog = ({
  address,
  defaultDescription,
  defaultTitle,
  hasAttachments,
  onClose,
  open,
  threadId,
}: {
  address: MailAddress | null
  defaultDescription?: string
  defaultTitle: string
  hasAttachments: boolean
  onClose: () => void
  open: boolean
  threadId: string | null
}) => {
  const { t } = useTranslation('mailConnections')
  const { pushToast } = useToasts()
  const openRoute = useOpenRoute()
  const projectsQuery = useProjects(open)
  const createTicket = useCreateTicketFromMail()

  const projects = useMemo(
    () => (projectsQuery.data ?? []).filter((project) => !project.archivedAt),
    [projectsQuery.data],
  )
  const [projectId, setProjectId] = useState('')
  const [title, setTitle] = useState(defaultTitle)
  const [description, setDescription] = useState(defaultDescription ?? '')
  const [includeAttachments, setIncludeAttachments] = useState(true)
  const [confirmSharedOpen, setConfirmSharedOpen] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setTitle(defaultTitle)
    setDescription(defaultDescription ?? '')
    setIncludeAttachments(hasAttachments)
    setConfirmSharedOpen(false)
    setErrorMessage(null)
  }, [defaultDescription, defaultTitle, hasAttachments, open])

  useEffect(() => {
    if (!open || projectId || projects.length === 0) return
    setProjectId(projects[0]!.id)
  }, [open, projectId, projects])

  const submit = (confirmSharedProject: boolean) => {
    if (!address || !threadId || !projectId) return
    setErrorMessage(null)
    createTicket.mutate(
      {
        address,
        body: {
          ...(confirmSharedProject ? { confirmSharedProject: true } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          includeAttachments: hasAttachments ? includeAttachments : false,
          projectId,
          ...(title.trim() ? { title: title.trim() } : {}),
        },
        threadId,
      },
      {
        onError: (error) => {
          if (error instanceof ApiClientError && error.code === 'CONFIRM_SHARED_PROJECT_REQUIRED') {
            setConfirmSharedOpen(true)
            return
          }
          setErrorMessage(formErrorMessage(error, t('bridges.createTicketFailed')))
        },
        onSuccess: (result) => {
          setConfirmSharedOpen(false)
          pushToast({
            actionLabel: t('bridges.openProject'),
            body: result.title,
            onOpen: () => void openRoute(`/projects/${result.projectId}`),
            title: t('bridges.ticketCreatedTitle'),
          })
          onClose()
        },
      },
    )
  }

  return (
    <>
      <Dialog
        dismissDisabled={createTicket.isPending}
        footer={(
          <>
            <button
              className="admin-button admin-button-secondary"
              disabled={createTicket.isPending}
              onClick={onClose}
              type="button"
            >
              {t('compose.cancel')}
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={!projectId || !title.trim() || createTicket.isPending}
              onClick={() => submit(false)}
              type="button"
            >
              {createTicket.isPending ? t('bridges.creatingTicket') : t('bridges.createTicket')}
            </button>
          </>
        )}
        onClose={onClose}
        open={open}
        title={t('bridges.createTicket')}
      >
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('bridges.selectProject')}</span>
            <select
              className="admin-input"
              onChange={(event) => setProjectId(event.target.value)}
              value={projectId}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('bridges.ticketTitle')}</span>
            <input
              className="admin-input"
              onChange={(event) => setTitle(event.target.value)}
              type="text"
              value={title}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('bridges.ticketDescription')}</span>
            <textarea
              className="admin-input min-h-[5.5rem] resize-y"
              onChange={(event) => setDescription(event.target.value)}
              value={description}
            />
          </label>
          {hasAttachments ? (
            <Checkbox
              checked={includeAttachments}
              label={t('bridges.includeAttachments')}
              onChange={setIncludeAttachments}
            />
          ) : null}
          <FormError>{errorMessage}</FormError>
        </div>
      </Dialog>

      <ConfirmDialog
        blocking
        body={t('bridges.confirmSharedProjectBody')}
        cancelLabel={t('compose.cancel')}
        confirmLabel={t('bridges.confirmSharedAction')}
        onCancel={() => setConfirmSharedOpen(false)}
        onConfirm={() => submit(true)}
        open={confirmSharedOpen}
        pending={createTicket.isPending}
        title={t('bridges.confirmSharedTitle')}
      />
    </>
  )
}

export const SendMailToFinanceDialog = ({
  address,
  onClose,
  target,
}: {
  address: MailAddress | null
  onClose: () => void
  target: FinanceBridgeTarget | null
}) => {
  const { t } = useTranslation('mailConnections')
  const { pushToast } = useToasts()
  const openRoute = useOpenRoute()
  const sendToFinance = useSendMailAttachmentToFinance()

  const [attachmentIndex, setAttachmentIndex] = useState(0)
  const [note, setNote] = useState('')
  const [confirmSharedOpen, setConfirmSharedOpen] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!target) return
    setAttachmentIndex(target.attachmentIndex)
    setNote('')
    setConfirmSharedOpen(false)
    setErrorMessage(null)
  }, [target])

  const selectedFile = target?.attachments[attachmentIndex]

  const submit = (confirmSharedFinance: boolean) => {
    if (!address || !target) return
    setErrorMessage(null)
    sendToFinance.mutate(
      {
        address,
        body: {
          attachmentIndex,
          ...(confirmSharedFinance ? { confirmSharedFinance: true } : {}),
          messageId: target.messageId,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        threadId: target.threadId,
      },
      {
        onError: (error) => {
          if (error instanceof ApiClientError && error.code === 'CONFIRM_SHARED_FINANCE_REQUIRED') {
            setConfirmSharedOpen(true)
            return
          }
          if (error instanceof ApiClientError && error.code === 'FINANCE_UNSUPPORTED_ATTACHMENT') {
            setErrorMessage(t('bridges.financeUnsupportedType'))
            return
          }
          if (error instanceof ApiClientError && error.code === 'FINANCE_ATTACHMENT_TOO_LARGE') {
            setErrorMessage(t('bridges.financeFileTooLarge'))
            return
          }
          setErrorMessage(formErrorMessage(error, t('bridges.sendToFinanceFailed')))
        },
        onSuccess: (result) => {
          setConfirmSharedOpen(false)
          pushToast({
            actionLabel: t('bridges.openFinance'),
            body: selectedFile?.filename ?? result.receiptId,
            onOpen: () => void openRoute(result.path),
            title: t('bridges.sentToFinanceTitle'),
          })
          onClose()
        },
      },
    )
  }

  return (
    <>
      <Dialog
        dismissDisabled={sendToFinance.isPending}
        footer={(
          <>
            <button
              className="admin-button admin-button-secondary"
              disabled={sendToFinance.isPending}
              onClick={onClose}
              type="button"
            >
              {t('compose.cancel')}
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={!selectedFile || sendToFinance.isPending}
              onClick={() => submit(false)}
              type="button"
            >
              {sendToFinance.isPending ? t('bridges.sendingToFinance') : t('bridges.sendToFinance')}
            </button>
          </>
        )}
        onClose={onClose}
        open={Boolean(target)}
        title={t('bridges.sendToFinance')}
      >
        <div className="grid gap-3">
          {target ? (
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-[color:var(--tx)]">{t('bridges.selectAttachment')}</span>
              <select
                className="admin-input"
                onChange={(event) => setAttachmentIndex(Number(event.target.value))}
                value={attachmentIndex}
              >
                {target.attachments.map((file, idx) => (
                  <option
                    disabled={!isFinanceSupportedMime(file.contentType)}
                    key={`${file.filename}:${idx}`}
                    value={idx}
                  >
                    {file.filename} ({file.contentType})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('bridges.note')}</span>
            <textarea
              className="admin-input min-h-[4.5rem] resize-y"
              onChange={(event) => setNote(event.target.value)}
              placeholder={t('bridges.notePlaceholder')}
              value={note}
            />
          </label>
          <FormError>{errorMessage}</FormError>
        </div>
      </Dialog>

      <ConfirmDialog
        blocking
        body={t('bridges.confirmSharedFinanceBody')}
        cancelLabel={t('compose.cancel')}
        confirmLabel={t('bridges.confirmSharedAction')}
        onCancel={() => setConfirmSharedOpen(false)}
        onConfirm={() => submit(true)}
        open={confirmSharedOpen}
        pending={sendToFinance.isPending}
        title={t('bridges.confirmSharedTitle')}
      />
    </>
  )
}

export const ShareMailInChannelDialog = ({
  address,
  onClose,
  open,
  subject,
  threadId,
}: {
  address: MailAddress | null
  onClose: () => void
  open: boolean
  subject?: string
  threadId: string | null
}) => {
  const { t } = useTranslation('mailConnections')
  const { pushToast } = useToasts()
  const openRoute = useOpenRoute()
  const channelsQuery = useChannels({ enabled: open })
  const share = useShareMailInChannel()

  const writableChannels = useMemo(
    () => (channelsQuery.data ?? []).filter((channel) => channel.viewerCanPost !== false),
    [channelsQuery.data],
  )
  const [channelId, setChannelId] = useState('')
  const [includeExcerpt, setIncludeExcerpt] = useState(true)
  const [note, setNote] = useState('')
  const [confirmSharedOpen, setConfirmSharedOpen] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setIncludeExcerpt(true)
    setNote('')
    setConfirmSharedOpen(false)
    setErrorMessage(null)
  }, [open])

  useEffect(() => {
    if (!open || channelId || writableChannels.length === 0) return
    setChannelId(writableChannels[0]!.id)
  }, [channelId, open, writableChannels])

  const submit = (confirmSharedChannel: boolean) => {
    if (!address || !threadId || !channelId) return
    setErrorMessage(null)
    share.mutate(
      {
        address,
        body: {
          channelId,
          ...(confirmSharedChannel ? { confirmSharedChannel: true } : {}),
          includeExcerpt,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        threadId,
      },
      {
        onError: (error) => {
          if (error instanceof ApiClientError && error.code === 'CONFIRM_SHARED_CHANNEL_REQUIRED') {
            setConfirmSharedOpen(true)
            return
          }
          setErrorMessage(formErrorMessage(error, t('bridges.shareInChannelFailed')))
        },
        onSuccess: (result) => {
          setConfirmSharedOpen(false)
          pushToast({
            actionLabel: t('bridges.openChannel'),
            body: subject || result.channelId,
            onOpen: () => void openRoute(result.path),
            title: t('bridges.sharedInChannelTitle'),
          })
          onClose()
        },
      },
    )
  }

  return (
    <>
      <Dialog
        dismissDisabled={share.isPending}
        footer={(
          <>
            <button
              className="admin-button admin-button-secondary"
              disabled={share.isPending}
              onClick={onClose}
              type="button"
            >
              {t('compose.cancel')}
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={!channelId || share.isPending}
              onClick={() => submit(false)}
              type="button"
            >
              {share.isPending ? t('bridges.sharingInChannel') : t('bridges.shareInChannel')}
            </button>
          </>
        )}
        onClose={onClose}
        open={open}
        title={t('bridges.shareInChannel')}
      >
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('bridges.selectChannel')}</span>
            <select
              className="admin-input"
              onChange={(event) => setChannelId(event.target.value)}
              value={channelId}
            >
              {writableChannels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {channel.type === 'dm' ? channel.label : `#${channel.label}`}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('bridges.note')}</span>
            <textarea
              className="admin-input min-h-[4.5rem] resize-y"
              onChange={(event) => setNote(event.target.value)}
              placeholder={t('bridges.notePlaceholder')}
              value={note}
            />
          </label>
          <Checkbox
            checked={includeExcerpt}
            label={t('bridges.includeExcerpt')}
            onChange={setIncludeExcerpt}
          />
          <FormError>{errorMessage}</FormError>
        </div>
      </Dialog>

      <ConfirmDialog
        blocking
        body={t('bridges.confirmSharedChannelBody')}
        cancelLabel={t('compose.cancel')}
        confirmLabel={t('bridges.confirmSharedAction')}
        onCancel={() => setConfirmSharedOpen(false)}
        onConfirm={() => submit(true)}
        open={confirmSharedOpen}
        pending={share.isPending}
        title={t('bridges.confirmSharedTitle')}
      />
    </>
  )
}
