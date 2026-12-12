import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'
import { useTranslation } from 'react-i18next'
import { useState, type FormEvent } from 'react'
import { CHANNEL_WEBHOOK_LIMIT, CHANNEL_WEBHOOK_NAME_MAX } from '@nessie/schemas'

import { useChannelWebhooks, useCreateChannelWebhook } from '../../../../facades/channels/webhooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../../lib/api-client'
import { CopyField } from '../../../shared/CopyField'
import { FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { DetailsWebhookRow, type RevealedWebhookAddress } from './DetailsWebhookRow'

/**
 * Details › Webhooks: addresses other tools post alerts to, each request one
 * message here (docs/standards/channel-webhooks.md). Who may manage them is
 * who may change the room. An address is shown once, as it is made: the server
 * keeps only a fingerprint of it, so the panel says so and offers a test
 * command beside it.
 */
export const DetailsWebhooks = ({ channel }: { channel: ChannelRecord }) => {
  const { t } = useTranslation('channels')
  const canManage = channel.viewerCanManage === true
  const archived = Boolean(channel.archivedAt)
  const webhooks = useChannelWebhooks(channel.id, canManage)
  const create = useCreateChannelWebhook(channel.id)
  const [name, setName] = useState('')
  const [revealed, setRevealed] = useState<RevealedWebhookAddress | null>(null)

  const list = webhooks.data ?? []
  const full = list.length >= CHANNEL_WEBHOOK_LIMIT

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const made = await create.mutateAsync({ name: trimmed }).catch(() => null)
    if (!made) return
    setName('')
    setRevealed({ name: made.webhook.name, url: made.url, webhookId: made.webhook.id })
  }

  if (!canManage) {
    return (
      <Section description={t('overhaul.webhooks.description')} title={t('overhaul.webhooks.title')}>
        <p className="text-sm text-[color:var(--tx3)]">{t('overhaul.channelChangePermission')}</p>
      </Section>
    )
  }

  return (
    <div className="grid gap-6">
      <Section description={t('overhaul.webhooks.description')} title={t('overhaul.webhooks.title')}>
        {revealed ? (
          <div
            className="grid gap-3 rounded-lg border border-[color:var(--sep)] p-4"
            data-testid="channel-webhook-address"
            role="status"
          >
            <p className="text-sm font-semibold text-[color:var(--tx)]">
              {t('overhaul.webhooks.addressReady', { name: revealed.name })}
            </p>
            <p className="text-sm text-[color:var(--tx2)]">{t('overhaul.webhooks.addressOnce')}</p>
            <CopyField label={t('overhaul.webhooks.address')} value={revealed.url} />
            <CopyField
              label={t('overhaul.webhooks.tryIt')}
              value={`curl -X POST -H 'Content-Type: application/json' -d '{"text":"${
                t('overhaul.webhooks.testMessage').replaceAll("'", '’').replaceAll('"', '”')
              }"}' ${revealed.url}`}
            />
            <div>
              <ChannelActionButton
                className="admin-button admin-button-secondary"
                onClick={() => setRevealed(null)}
                type="button"
              >
                {t('overhaul.webhooks.done')}
              </ChannelActionButton>
            </div>
          </div>
        ) : null}

        {list.length > 0 ? (
          <ul className="grid divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]">
            {list.map((webhook) => (
              <DetailsWebhookRow
                archived={archived}
                channelId={channel.id}
                key={webhook.id}
                onRevealed={setRevealed}
                webhook={webhook}
              />
            ))}
          </ul>
        ) : null}

        <FormError>
          {webhooks.error ? formErrorMessage(webhooks.error, t('overhaul.webhooks.loadFailed')) : undefined}
        </FormError>
      </Section>

      {archived ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('overhaul.webhooks.archived')}</p>
      ) : full ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('overhaul.webhooks.limit', { max: CHANNEL_WEBHOOK_LIMIT })}
        </p>
      ) : (
        <Section title={t('overhaul.webhooks.add')}>
          <form className="grid gap-2" onSubmit={(event) => void submit(event)}>
            <div className="flex flex-wrap items-end gap-2">
              <FormField className="min-w-0 flex-1 basis-56" label={t('overhaul.webhooks.name')}>
                <Input
                  maxLength={CHANNEL_WEBHOOK_NAME_MAX}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('overhaul.webhooks.namePlaceholder')}
                  value={name}
                />
              </FormField>
              <ChannelActionButton
                className="admin-button admin-button-primary"
                disabled={!name.trim() || create.isPending}
                type="submit"
              >
                {t('overhaul.webhooks.create')}
              </ChannelActionButton>
            </div>
            <p className="text-xs text-[color:var(--tx3)]">{t('overhaul.webhooks.nameHelp')}</p>
            <FormError>
              {create.error ? formErrorMessage(create.error, t('overhaul.webhooks.createFailed')) : undefined}
            </FormError>
          </form>
        </Section>
      )}
    </div>
  )
}
