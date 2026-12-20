import { useEffect, useMemo, useState, type ReactNode } from 'react'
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
import { FormDialog } from '../../shared/FormDialog'
import { isFinanceSupportedMime } from '../mailbox/EmailMessageAttachments'

export type FinanceBridgeTarget = {
  attachmentIndex: number
  attachments: ReadonlyArray<ConnectedMailAttachment>
  messageId: string
  threadId: string
}

type BridgeMutation<TVariables, TResult> = {
  isPending: boolean
  mutate: (
    variables: TVariables,
    options?: { onError?: (error: unknown) => void; onSuccess?: (result: TResult) => void },
  ) => void
}

/**
 * Shared scaffold for the four mail-to-workspace bridge dialogs: FormDialog +
 * blocking ConfirmDialog for shared-destination confirmation + toast with route link.
 */
export const MailBridgeActionDialog = <TVariables, TResult>({
  buildVariables,
  children,
  confirmBody,
  confirmCode,
  confirmLabel,
  confirmTitle,
  errorCodes,
  errorFallback,
  mutation,
  onClose,
  open,
  pendingLabel,
  resetKey,
  submitDisabled = false,
  submitLabel,
  title,
  toastFor,
}: {
  buildVariables: (confirmed: boolean) => TVariables | null
  children: ReactNode
  confirmBody: string
  confirmCode: string
  confirmLabel: string
  confirmTitle: string
  errorCodes?: Record<string, string>
  errorFallback: string
  mutation: BridgeMutation<TVariables, TResult>
  onClose: () => void
  open: boolean
  pendingLabel: string
  resetKey: unknown
  submitDisabled?: boolean
  submitLabel: string
  title: string
  toastFor: (result: TResult) => { actionLabel: string; body: string; path: string; title: string }
}) => {
  const { t } = useTranslation('mailConnections')
  const { pushToast } = useToasts()
  const openRoute = useOpenRoute()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setConfirmOpen(false)
    setErrorMessage(null)
  }, [open, resetKey])

  const submit = (confirmed: boolean) => {
    const variables = buildVariables(confirmed)
    if (!variables) return
    setErrorMessage(null)
    mutation.mutate(variables, {
      onError: (error) => {
        if (error instanceof ApiClientError && error.code === confirmCode) {
          setConfirmOpen(true)
          return
        }
        const mapped = error instanceof ApiClientError && error.code ? errorCodes?.[error.code] : undefined
        setErrorMessage(mapped ?? formErrorMessage(error, errorFallback))
      },
      onSuccess: (result) => {
        setConfirmOpen(false)
        const toast = toastFor(result)
        pushToast({
          actionLabel: toast.actionLabel,
          body: toast.body,
          onOpen: () => void openRoute(toast.path),
          title: toast.title,
        })
        onClose()
      },
    })
  }

  return (
    <>
      <FormDialog
        cancelLabel={t('compose.cancel')}
        error={errorMessage}
        largeClose={false}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault()
          submit(false)
        }}
        open={open}
        pending={mutation.isPending}
        pendingLabel={pendingLabel}
        submitDisabled={submitDisabled}
        submitLabel={submitLabel}
        title={title}
      >
        <div className="grid gap-3">{children}</div>
      </FormDialog>
      <ConfirmDialog
        blocking
        body={confirmBody}
        cancelLabel={t('compose.cancel')}
        confirmLabel={confirmLabel}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => submit(true)}
        open={confirmOpen}
        pending={mutation.isPending}
        title={confirmTitle}
      />
    </>
  )
}

export const isWritableProject = (project: {
  archivedAt?: string | null
  viewerCanWrite?: boolean
}): boolean => !project.archivedAt && project.viewerCanWrite !== false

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
  const projectsQuery = useProjects(open)
  const createTicket = useCreateTicketFromMail()
  const projects = useMemo(
    () => (projectsQuery.data ?? []).filter(isWritableProject),
    [projectsQuery.data],
  )
  const [projectId, setProjectId] = useState('')
  const [title, setTitle] = useState(defaultTitle)
  const [description, setDescription] = useState(defaultDescription ?? '')
  const [includeAttachments, setIncludeAttachments] = useState(true)

  useEffect(() => {
    if (!open) return
    setTitle(defaultTitle)
    setDescription(defaultDescription ?? '')
    setIncludeAttachments(hasAttachments)
  }, [defaultDescription, defaultTitle, hasAttachments, open])

  useEffect(() => {
    if (!open) return
    if (projects.length === 0) {
      if (projectId) setProjectId('')
      return
    }
    if (!projects.some((project) => project.id === projectId)) {
      setProjectId(projects[0]!.id)
    }
  }, [open, projectId, projects])

  return (
    <MailBridgeActionDialog
      buildVariables={(confirmSharedProject) => (address && threadId && projectId ? {
        address,
        body: {
          ...(confirmSharedProject ? { confirmSharedProject: true } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          includeAttachments: hasAttachments ? includeAttachments : false,
          projectId,
          ...(title.trim() ? { title: title.trim() } : {}),
        },
        threadId,
      } : null)}
      confirmBody={t('bridges.confirmSharedProjectBody')}
      confirmCode="CONFIRM_SHARED_PROJECT_REQUIRED"
      confirmLabel={t('bridges.confirmSharedAction')}
      confirmTitle={t('bridges.confirmSharedTitle')}
      errorFallback={t('bridges.createTicketFailed')}
      mutation={createTicket}
      onClose={onClose}
      open={open}
      pendingLabel={t('bridges.creatingTicket')}
      resetKey={`${defaultTitle}:${defaultDescription ?? ''}:${hasAttachments}`}
      submitDisabled={!projectId || !title.trim() || projects.length === 0}
      submitLabel={t('bridges.createTicket')}
      title={t('bridges.createTicket')}
      toastFor={(result) => ({
        actionLabel: t('bridges.openProject'),
        body: result.title,
        path: `/projects/${result.projectId}`,
        title: t('bridges.ticketCreatedTitle'),
      })}
    >
      {projectsQuery.isSuccess && projects.length === 0 ? (
        <p className="text-sm text-[color:var(--tx3)]" role="status">
          {t('bridges.noWritableProjects')}
        </p>
      ) : (
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-[color:var(--tx)]">{t('bridges.selectProject')}</span>
          <select className="admin-input" disabled={projects.length === 0}
            onChange={(event) => setProjectId(event.target.value)} value={projectId}>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
      )}
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-[color:var(--tx)]">{t('bridges.ticketTitle')}</span>
        <input className="admin-input" onChange={(event) => setTitle(event.target.value)} type="text" value={title} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-[color:var(--tx)]">{t('bridges.ticketDescription')}</span>
        <textarea className="admin-input min-h-[5.5rem] resize-y" onChange={(event) => setDescription(event.target.value)}
          value={description} />
      </label>
      {hasAttachments ? (
        <Checkbox checked={includeAttachments} label={t('bridges.includeAttachments')} onChange={setIncludeAttachments} />
      ) : null}
    </MailBridgeActionDialog>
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
  const sendToFinance = useSendMailAttachmentToFinance()
  const [attachmentIndex, setAttachmentIndex] = useState(0)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!target) return
    setAttachmentIndex(target.attachmentIndex)
    setAmount('')
    setNote('')
  }, [target])

  const selectedFile = target?.attachments[attachmentIndex]

  return (
    <MailBridgeActionDialog
      buildVariables={(confirmSharedFinance) => (address && target ? {
        address,
        body: {
          attachmentIndex,
          ...(amount.trim() ? { amount: amount.trim() } : {}),
          ...(confirmSharedFinance ? { confirmSharedFinance: true } : {}),
          messageId: target.messageId,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        threadId: target.threadId,
      } : null)}
      confirmBody={t('bridges.confirmSharedFinanceBody')}
      confirmCode="CONFIRM_SHARED_FINANCE_REQUIRED"
      confirmLabel={t('bridges.confirmSharedAction')}
      confirmTitle={t('bridges.confirmSharedTitle')}
      errorCodes={{
        FINANCE_AMOUNT_REQUIRED: t('bridges.financeAmountRequired'),
        FINANCE_ATTACHMENT_TOO_LARGE: t('bridges.financeFileTooLarge'),
        FINANCE_UNSUPPORTED_ATTACHMENT: t('bridges.financeUnsupportedType'),
      }}
      errorFallback={t('bridges.sendToFinanceFailed')}
      mutation={sendToFinance}
      onClose={onClose}
      open={Boolean(target)}
      pendingLabel={t('bridges.sendingToFinance')}
      resetKey={target}
      submitDisabled={!selectedFile}
      submitLabel={t('bridges.sendToFinance')}
      title={t('bridges.sendToFinance')}
      toastFor={(result) => ({
        actionLabel: t('bridges.openFinance'),
        body: selectedFile?.filename ?? result.receiptId,
        path: result.path,
        title: t('bridges.sentToFinanceTitle'),
      })}
    >
      {target ? (
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-[color:var(--tx)]">{t('bridges.selectAttachment')}</span>
          <select className="admin-input" onChange={(event) => setAttachmentIndex(Number(event.target.value))}
            value={attachmentIndex}>
            {target.attachments.map((file, idx) => (
              <option disabled={!isFinanceSupportedMime(file.contentType)} key={`${file.filename}:${idx}`} value={idx}>
                {file.filename} ({file.contentType})
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-[color:var(--tx)]">{t('bridges.amount')}</span>
        <input className="admin-input" inputMode="decimal" onChange={(event) => setAmount(event.target.value)}
          placeholder={t('bridges.amountPlaceholder')} required type="text" value={amount} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-[color:var(--tx)]">{t('bridges.note')}</span>
        <textarea className="admin-input min-h-[4.5rem] resize-y" onChange={(event) => setNote(event.target.value)}
          placeholder={t('bridges.notePlaceholder')} value={note} />
      </label>
    </MailBridgeActionDialog>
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
  const channelsQuery = useChannels({ enabled: open })
  const share = useShareMailInChannel()
  const writableChannels = useMemo(
    () => (channelsQuery.data ?? []).filter((channel) => channel.viewerCanPost !== false),
    [channelsQuery.data],
  )
  const [channelId, setChannelId] = useState('')
  const [includeExcerpt, setIncludeExcerpt] = useState(true)
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!open) return
    setIncludeExcerpt(true)
    setNote('')
  }, [open])

  useEffect(() => {
    if (!open || channelId || writableChannels.length === 0) return
    setChannelId(writableChannels[0]!.id)
  }, [channelId, open, writableChannels])

  return (
    <MailBridgeActionDialog
      buildVariables={(confirmSharedChannel) => (address && threadId && channelId ? {
        address,
        body: {
          channelId,
          ...(confirmSharedChannel ? { confirmSharedChannel: true } : {}),
          includeExcerpt,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        threadId,
      } : null)}
      confirmBody={t('bridges.confirmSharedChannelBody')}
      confirmCode="CONFIRM_SHARED_CHANNEL_REQUIRED"
      confirmLabel={t('bridges.confirmSharedAction')}
      confirmTitle={t('bridges.confirmSharedTitle')}
      errorFallback={t('bridges.shareInChannelFailed')}
      mutation={share}
      onClose={onClose}
      open={open}
      pendingLabel={t('bridges.sharingInChannel')}
      resetKey={threadId}
      submitDisabled={!channelId}
      submitLabel={t('bridges.shareInChannel')}
      title={t('bridges.shareInChannel')}
      toastFor={(result) => ({
        actionLabel: t('bridges.openChannel'),
        body: subject || result.channelId,
        path: result.path,
        title: t('bridges.sharedInChannelTitle'),
      })}
    >
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-[color:var(--tx)]">{t('bridges.selectChannel')}</span>
        <select className="admin-input" onChange={(event) => setChannelId(event.target.value)} value={channelId}>
          {writableChannels.map((channel) => (
            <option key={channel.id} value={channel.id}>
              {channel.type === 'dm' ? channel.label : `#${channel.label}`}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-[color:var(--tx)]">{t('bridges.note')}</span>
        <textarea className="admin-input min-h-[4.5rem] resize-y" onChange={(event) => setNote(event.target.value)}
          placeholder={t('bridges.notePlaceholder')} value={note} />
      </label>
      <Checkbox checked={includeExcerpt} label={t('bridges.includeExcerpt')} onChange={setIncludeExcerpt} />
    </MailBridgeActionDialog>
  )
}
