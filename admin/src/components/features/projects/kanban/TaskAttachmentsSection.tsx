import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  faArrowUpRightFromSquare,
  faDownload,
  faTriangleExclamation,
  faUpload,
  faXmark,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { COMMENT_REMOVAL_REASON, sanitizeHttpUrl, type TaskAttachmentRecord } from '@nessie/schemas'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Skeleton } from '../../../primitives/Skeleton'
import { canViewAttachment, useAttachmentViewer } from '../../../shared/AttachmentViewer'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { DropZoneOverlay } from '../../../shared/DropZoneOverlay'
import { DelegatedTicketIdentity } from '../../../shared/DelegatedTicketIdentity'
import { UserAvatar } from '../../../shared/UserAvatar'
import { iconForFilename } from '../../../shared/file-icons'
import { actorKindWord, useActorNames } from '../../../shared/ActorName'
import { PROVIDER_LABEL } from '../../../../facades/board-sources/hooks'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import {
  useRemoveTaskAttachment,
  useStartTaskUpload,
  useTaskAttachments,
} from '../../../../facades/task-attachments/hooks'
import { useFileDrop } from '../../../../hooks/useFileDrop'
import { formatBytes, isUploadAborted } from '../../../../lib/upload-xhr'
import { attachmentThumbnailPath, downloadAuthedPath } from '../../../../lib/uploads'
import { useAuthedObjectUrlFromPath } from '../../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { RemoveAttachmentDialog } from './RemoveAttachmentDialog'
import { ProviderTile, asAttachmentRecord, exactTime, relativeTime } from './TaskCommentRow'

type Uploading = { abort: () => void; error?: string; filename: string; key: string; pct: number }

const iconButtonClass = [
  'flex h-8 w-8 flex-none items-center justify-center rounded text-[color:var(--tx3)]',
  'hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)]',
].join(' ')

const rowClass = 'flex min-h-12 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-[color:var(--overlay-weak)]'

const Thumbnail = ({ attachment, token }: { attachment: TaskAttachmentRecord; token: string | null }) => {
  const url = useAuthedObjectUrlFromPath(
    attachment.hasThumbnail && (!attachment.external || attachment.external.status === 'stored')
      ? attachmentThumbnailPath(attachment.id)
      : null,
    token,
  )
  return (
    <span className="flex h-10 w-10 flex-none items-center justify-center overflow-hidden rounded-md bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]">
      {url ? (
        <img alt="" className="h-full w-full object-cover" src={url} />
      ) : attachment.external?.status === 'link' ? (
        <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
      ) : attachment.external?.status === 'failed' ? (
        <FontAwesomeIcon className="text-[color:var(--warning-text)]" icon={faTriangleExclamation} />
      ) : (
        <FontAwesomeIcon icon={iconForFilename(attachment.filename)} />
      )}
    </span>
  )
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * Files on the ticket (ui.md §5.5): uploaded here, dropped here, pasted into
 * the description or a comment, or copied in from the source. Uploads and
 * removals are immediate — the file is the ticket's the moment it lands, not
 * when *Save changes* is pressed.
 *
 * Removing is a mark, not a delete (board-labels-and-attachment-removal.md
 * §9): anyone who may edit the ticket removes a file, with a reason if they
 * have one; the row stays, dimmed, still downloadable, and says who uploaded
 * it, who removed it, when and why.
 */
export const TaskAttachmentsSection = ({ canEdit, externalLink, taskId }: {
  canEdit: boolean
  externalLink?: TaskRecord['externalLink']
  taskId: string
}) => {
  const { t, i18n } = useTranslation('projects')
  const { t: tCommon } = useTranslation('common')
  const { me, token } = useAuthSession()
  const resolveActor = useActorNames()
  const attachmentsQuery = useTaskAttachments(taskId)
  const startUpload = useStartTaskUpload()
  const removeAttachment = useRemoveTaskAttachment(taskId)
  // The ticket dialog is itself a modal, so its viewer is the blocking nesting:
  // a second modal would tie with it and Back would close the dialog beneath.
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token, { blocking: true })
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState<Uploading[]>([])
  const [confirming, setConfirming] = useState<TaskAttachmentRecord | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const actorTitle = (kind: string, id: string) =>
    tCommon('actorKind.identity', { kind: actorKindWord(kind, tCommon), id })

  const patch = (key: string, next: Partial<Uploading> | null) =>
    setUploading((rows) => next === null
      ? rows.filter((row) => row.key !== key)
      : rows.map((row) => (row.key === key ? { ...row, ...next } : row)))

  const upload = useCallback((files: File[]) => {
    for (const file of files) {
      const key = `${file.name}:${file.size}:${Math.random().toString(36).slice(2)}`
      const started = startUpload(file, {
        onProgress: ({ pct }) => patch(key, { pct }),
        taskId,
      })
      setUploading((rows) => [...rows, { abort: started.abort, filename: file.name, key, pct: 0 }])
      started.result
        .then(() => patch(key, null))
        .catch((cause: unknown) => {
          if (isUploadAborted(cause)) patch(key, null)
          else patch(key, { error: formErrorMessage(cause, t('attachments.uploadFailed')) })
        })
    }
  }, [startUpload, t, taskId])

  const drop = useFileDrop(upload, !canEdit)
  const attachments = attachmentsQuery.data ?? []
  const sourceUrl = sanitizeHttpUrl(externalLink?.externalUrl)
  const removedCount = attachments.filter((attachment) => attachment.removed).length
  const liveCount = attachments.length - removedCount

  const askRemove = (attachment: TaskAttachmentRecord) => {
    setError(null)
    setRemoveError(null)
    setConfirming(attachment)
  }

  const remove = (attachment: TaskAttachmentRecord, reason: string) => {
    setRemoveError(null)
    removeAttachment.mutate({ attachmentId: attachment.id, reason }, {
      onError: (cause) => {
        // Somebody else got there first: the refetch the mutation settles
        // with shows who, so there is nothing left to ask.
        if (cause instanceof ApiClientError && cause.status === 409) setConfirming(null)
        else setRemoveError(formErrorMessage(cause, t('attachments.removeError', { name: attachment.filename })))
      },
      onSuccess: () => setConfirming(null),
    })
  }

  const open = (attachment: TaskAttachmentRecord) => {
    if (!me) return
    const record = asAttachmentRecord(attachment, me.context.organizationId)
    if (canViewAttachment(record)) openAttachment(record)
    else void downloadAuthedPath(attachment.downloadPath, attachment.filename, token).catch(() => undefined)
  }

  const remover = (removal: NonNullable<TaskAttachmentRecord['removed']>) => {
    if (removal.delegatedOwner) return <span className="inline-flex items-center gap-1.5">
      <UserAvatar displayName={removal.delegatedOwner.name ?? t('attachments.someone')} size={16}
        token={token} userId={removal.delegatedOwner.userId} />
      <DelegatedTicketIdentity owner={removal.delegatedOwner} interactive={false} />
    </span>
    if (removal.byUserId) {
      const actor = resolveActor('user', removal.byUserId)
      return (
        <span className="inline-flex items-center gap-1.5" title={actorTitle(actor.kind, actor.id)}>
          <UserAvatar displayName={actor.name} size={16} token={token} userId={removal.byUserId} />
          <span>{actor.name}</span>
        </span>
      )
    }
    if (removal.byAgentId) {
      const actor = resolveActor('agent', removal.byAgentId)
      return (
        <span className="inline-flex items-center gap-1.5" title={actorTitle(actor.kind, actor.id)}>
          <AgentAvatar agentId={removal.byAgentId} size={16} token={token} />
          <span>{actor.name}</span>
        </span>
      )
    }
    return <span>{t('attachments.someone')}</span>
  }

  const removalLine = (removal: NonNullable<TaskAttachmentRecord['removed']>) => (
    <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-[color:var(--tx3)]" data-testid="attachment-removal">
      <span className="inline-flex items-center gap-1.5">{t('attachments.removedBy')} {remover(removal)}</span>
      <span aria-hidden="true">·</span>
      <time
        dateTime={removal.at}
        title={exactTime(removal.at, i18n.language)}
      >
        {relativeTime(removal.at, Date.now(), t, i18n.language)}
      </time>
      {removal.reason === COMMENT_REMOVAL_REASON ? (
        <span className="italic">{t('attachments.removedWithComment')}</span>
      ) : removal.reason ? (
        <span className="min-w-0 break-words text-[color:var(--tx2)]">“{removal.reason}”</span>
      ) : null}
    </span>
  )

  const who = (attachment: TaskAttachmentRecord) => {
    if (attachment.external) {
      return (
        <span className="flex items-center gap-1.5">
          <ProviderTile provider={attachment.external.provider} size={16} />
          {t('attachments.fromProvider', { provider: PROVIDER_LABEL[attachment.external.provider] })}
        </span>
      )
    }
    if (!attachment.uploaderUserId) return null
    const actor = resolveActor('user', attachment.uploaderUserId)
    return (
      <span className="flex items-center gap-1.5" title={actorTitle(actor.kind, actor.id)}>
        <UserAvatar displayName={actor.name} size={16} token={token} userId={attachment.uploaderUserId} />
        {actor.name}
      </span>
    )
  }

  const row = (attachment: TaskAttachmentRecord) => {
    const external = attachment.external
    if (external && external.status !== 'stored') {
      const externalUrl = sanitizeHttpUrl(external.externalUrl)
      const provider = PROVIDER_LABEL[external.provider]
      const failed = external.status === 'failed'
      return (
        <li className={rowClass} data-attachment-id={attachment.id} key={attachment.id}>
          <Thumbnail attachment={attachment} token={token} />
          <div className="grid min-w-0 flex-1">
            <span className="truncate text-sm text-[color:var(--tx)]" title={external.title ?? attachment.filename}>
              {failed ? t('attachments.copyFailed', { provider }) : external.title ?? attachment.filename}
            </span>
            <span className="truncate text-xs text-[color:var(--tx3)]">
              {failed ? external.title ?? attachment.filename : hostOf(external.externalUrl)}
            </span>
          </div>
          {externalUrl ? <a
            className="text-xs text-[color:var(--tx2)] underline hover:text-[color:var(--tx)]"
            href={externalUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {failed ? t('attachments.openInProvider', { provider }) : t('attachments.openExternal')}
          </a> : null}
        </li>
      )
    }
    const removal = attachment.removed
    return (
      <li
        className={removal ? `${rowClass} task-attachment-removed` : rowClass}
        data-attachment-id={attachment.id}
        data-attachment-removed={removal ? 'true' : undefined}
        key={attachment.id}
      >
        <button
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={() => open(attachment)}
          type="button"
        >
          <span className="task-attachment-thumb flex-none">
            <Thumbnail attachment={attachment} token={token} />
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="task-attachment-name truncate text-sm text-[color:var(--tx)]" title={attachment.filename}>
                {attachment.filename}
              </span>
              {attachment.inline ? (
                <Pill size="sm" tone="muted" uppercase={false}>
                  {attachment.commentId ? t('attachments.inComment') : t('attachments.inDescription')}
                </Pill>
              ) : null}
              {removal ? (
                <Pill size="sm" tone="muted" uppercase={false}>{t('attachments.removed')}</Pill>
              ) : null}
            </span>
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-[color:var(--tx3)]">
              <span>{formatBytes(Number(attachment.sizeBytes))}</span>
              {who(attachment)}
              <time dateTime={attachment.createdAt} title={exactTime(attachment.createdAt, i18n.language)}>
                {relativeTime(attachment.createdAt, Date.now(), t, i18n.language)}
              </time>
            </span>
            {removal ? removalLine(removal) : null}
          </span>
        </button>
        <button
          aria-label={t('attachments.downloadNamed', { name: attachment.filename })}
          className={iconButtonClass}
          onClick={() => void downloadAuthedPath(attachment.downloadPath, attachment.filename, token)
            .catch(() => setError(t('attachments.downloadError', { name: attachment.filename })))}
          title={t('attachments.download')}
          type="button"
        >
          <FontAwesomeIcon icon={faDownload} />
        </button>
        {canEdit && !external && !removal ? (
          <button
            aria-label={t('attachments.removeNamed', { name: attachment.filename })}
            className={iconButtonClass}
            onClick={() => askRemove(attachment)}
            title={t('attachments.remove')}
            type="button"
          >
            <FontAwesomeIcon icon={faXmark} />
          </button>
        ) : null}
      </li>
    )
  }

  return (
    <section
      aria-label={t('attachments.title')}
      className="relative grid gap-2"
      data-testid="task-attachments"
      {...drop.dropHandlers}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel as="span" size="sm">
          {t('attachments.title')}{liveCount > 0 ? ` · ${liveCount}` : ''}
          {removedCount > 0 ? ` · ${t('attachments.removedCount', { count: removedCount })}` : ''}
        </SectionLabel>
        {canEdit ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact gap-1.5"
            onClick={() => fileInputRef.current?.click()}
            type="button"
          >
            <FontAwesomeIcon icon={faUpload} />
            {t('attachments.uploadFile')}
          </button>
        ) : null}
        <input
          disabled={!canEdit}
          aria-hidden="true"
          className="hidden"
          data-testid="task-attachments-input"
          multiple
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (files.length > 0) upload(files)
          }}
          ref={fileInputRef}
          tabIndex={-1}
          type="file"
        />
      </div>

      {externalLink ? (
        <ul className="grid gap-0.5">
          <li className={rowClass} data-testid="task-source-issue">
            <span className="flex h-10 w-10 flex-none items-center justify-center rounded-md bg-[color:var(--overlay-weak)]">
              <ProviderTile provider={externalLink.provider} size={24} />
            </span>
            <div className="grid min-w-0 flex-1">
              <span className="truncate text-sm text-[color:var(--tx)]" title={externalLink.externalKey}>
                {PROVIDER_LABEL[externalLink.provider]} {externalLink.externalKey}
              </span>
              <span className="truncate text-xs text-[color:var(--tx3)]">{hostOf(externalLink.externalUrl)}</span>
              {externalLink.writeMode === 'read_only' ? (
                <p className="mt-1 text-xs text-[color:var(--tx3)]">
                  {t('taskDialog.readOnlySource', { provider: PROVIDER_LABEL[externalLink.provider] })}
                </p>
              ) : null}
            </div>
            {sourceUrl ? <a
              className="flex-none text-xs text-[color:var(--tx2)] underline hover:text-[color:var(--tx)]"
              href={sourceUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              {t('attachments.openExternal')}
            </a> : null}
          </li>
        </ul>
      ) : null}

      {attachmentsQuery.isLoading ? (
        <Skeleton count={2} variant="list" />
      ) : attachmentsQuery.isError ? (
        <Notice size="sm" tone="danger">
          {t('attachments.loadError')}{' '}
          <button className="underline" onClick={() => void attachmentsQuery.refetch()} type="button">
            {t('attachments.retry')}
          </button>
        </Notice>
      ) : attachments.length === 0 && uploading.length === 0 ? (
        <p className="py-1 text-sm text-[color:var(--tx3)]">
          {canEdit ? t('attachments.emptyEditable') : t('attachments.empty')}
        </p>
      ) : (
        <ul className="grid gap-0.5">
          {uploading.map((entry) => (
            <li className={rowClass} data-uploading="true" key={entry.key}>
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-md bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]">
                <FontAwesomeIcon icon={iconForFilename(entry.filename)} />
              </span>
              <span className="grid min-w-0 flex-1 gap-1">
                <span className="truncate text-sm text-[color:var(--tx)]">{entry.filename}</span>
                {entry.error ? (
                  <span className="text-xs text-[color:var(--danger-text)]">{entry.error}</span>
                ) : (
                  <span className="h-1 overflow-hidden rounded-full bg-[color:var(--overlay)]">
                    <span className="block h-full bg-[color:var(--accent)]" style={{ width: `${entry.pct}%` }} />
                  </span>
                )}
              </span>
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => {
                  if (entry.error) patch(entry.key, null)
                  else entry.abort()
                }}
                type="button"
              >
                {entry.error ? t('attachments.dismiss') : t('attachments.cancel')}
              </button>
            </li>
          ))}
          {attachments.map(row)}
        </ul>
      )}

      {error ? <Notice role="alert" size="sm" tone="danger">{error}</Notice> : null}
      <DropZoneOverlay active={drop.isDragging} count={drop.draggingCount} label={t('attachments.dropFiles')} />
      {attachmentViewer}
      <RemoveAttachmentDialog
        attachment={confirming}
        error={removeError}
        onCancel={() => setConfirming(null)}
        onConfirm={(reason) => {
          if (confirming) remove(confirming, reason)
        }}
        pending={removeAttachment.isPending}
      />
    </section>
  )
}
