import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'
import { useTranslation } from 'react-i18next'
import { useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import { CHANNEL_WEBHOOK_NAME_MAX, type ChannelWebhookRecord, type ChannelWebhookWithUrl } from '@nessie/schemas'

import {
  useDeleteChannelWebhook,
  useRenameChannelWebhook,
  useReplaceChannelWebhookUrl,
} from '../../../../facades/channels/webhooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'

type Pending = 'new-address' | 'delete' | null

/**
 * One webhook: its name (the sender its messages show), the end of its
 * address so a person can match the one a tool holds, and when it last posted.
 * A new address stops the old one at once, so both it and Delete ask first.
 */
export const DetailsWebhookRow = ({
  archived,
  channelId,
  setRevealed,
  webhook,
}: {
  archived: boolean
  channelId: string
  setRevealed: Dispatch<SetStateAction<ChannelWebhookWithUrl | null>>
  webhook: ChannelWebhookRecord
}) => {
  const { i18n, t } = useTranslation('channels')
  const rename = useRenameChannelWebhook(channelId)
  const replace = useReplaceChannelWebhookUrl(channelId)
  const remove = useDeleteChannelWebhook(channelId)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(webhook.name)
  const [pending, setPending] = useState<Pending>(null)
  const busy = rename.isPending || replace.isPending || remove.isPending
  const locale = i18n.resolvedLanguage ?? i18n.language

  const saveName = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || trimmed === webhook.name) {
      setEditing(false)
      return
    }
    const renamed = await rename.mutateAsync({ name: trimmed, webhookId: webhook.id }).catch(() => null)
    if (!renamed) return
    setRevealed((current) => current?.webhook.id === renamed.id ? { ...current, webhook: renamed } : current)
    setEditing(false)
  }

  const newAddress = async () => {
    const made = await replace.mutateAsync({ webhookId: webhook.id }).catch(() => null)
    setPending(null)
    if (made) setRevealed(made)
  }

  const confirmDelete = async () => {
    const deleted = await remove.mutateAsync({ webhookId: webhook.id }).then(() => true, () => false)
    if (deleted) setRevealed((current) => current?.webhook.id === webhook.id ? null : current)
    setPending(null)
  }

  const error = rename.error ?? replace.error ?? remove.error
  const facts = [
    t('overhaul.webhooks.endsIn', { hint: webhook.tokenHint }),
    webhook.lastUsedAt
      ? t('overhaul.webhooks.lastMessage', { when: formatRelativeTime(webhook.lastUsedAt, locale) })
      : t('overhaul.webhooks.noMessages'),
    ...(webhook.createdBy?.name ? [t('overhaul.webhooks.addedBy', { name: webhook.createdBy.name })] : []),
  ]

  return (
    <li className="grid gap-2 py-3" data-testid="channel-webhook-row">
      {editing ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => void saveName(event)}>
          <Input
            aria-label={t('overhaul.webhooks.name')}
            autoFocus
            className="min-w-0 flex-1 basis-48"
            maxLength={CHANNEL_WEBHOOK_NAME_MAX}
            onChange={(event) => setName(event.target.value)}
            value={name}
          />
          <ChannelActionButton className="admin-button admin-button-primary" disabled={busy || !name.trim()} type="submit">
            {t('overhaul.webhooks.save')}
          </ChannelActionButton>
          <ChannelActionButton
            className="admin-button admin-button-secondary"
            onClick={() => { setName(webhook.name); setEditing(false) }}
            type="button"
          >
            {t('overhaul.webhooks.cancel')}
          </ChannelActionButton>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid min-w-0 gap-0.5">
            <span className="truncate text-sm font-semibold text-[color:var(--tx)]">{webhook.name}</span>
            <span className="text-xs text-[color:var(--tx3)]">{facts.join(' · ')}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <ChannelActionButton
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={busy}
              onClick={() => { setName(webhook.name); setEditing(true) }}
              type="button"
            >
              {t('overhaul.webhooks.rename')}
            </ChannelActionButton>
            <ChannelActionButton
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={busy || archived}
              onClick={() => setPending('new-address')}
              type="button"
            >
              {t('overhaul.webhooks.newAddress')}
            </ChannelActionButton>
            <ChannelActionButton
              className="admin-button admin-button-secondary admin-button-compact admin-button-danger"
              disabled={busy}
              onClick={() => setPending('delete')}
              type="button"
            >
              {t('overhaul.webhooks.delete')}
            </ChannelActionButton>
          </div>
        </div>
      )}
      <FormError>{error ? formErrorMessage(error, t('overhaul.webhooks.changeFailed')) : undefined}</FormError>
      <ConfirmDialog
        body={t('overhaul.webhooks.newAddressBody', { name: webhook.name })}
        confirmLabel={t('overhaul.webhooks.newAddress')}
        onCancel={() => setPending(null)}
        onConfirm={() => void newAddress()}
        open={pending === 'new-address'}
        pending={replace.isPending}
        title={t('overhaul.webhooks.newAddressQuestion')}
      />
      <ConfirmDialog
        body={t('overhaul.webhooks.deleteBody', { name: webhook.name })}
        confirmLabel={t('overhaul.webhooks.delete')}
        destructive
        onCancel={() => setPending(null)}
        onConfirm={() => void confirmDelete()}
        open={pending === 'delete'}
        pending={remove.isPending}
        title={t('overhaul.webhooks.deleteQuestion')}
      />
    </li>
  )
}
