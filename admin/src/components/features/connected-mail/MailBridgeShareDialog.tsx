import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useChannels } from '../../../facades/channels/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { type MailAddress, useShareMailInChannel } from '../../../facades/mail/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { Checkbox } from '../../primitives/Checkbox'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'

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
