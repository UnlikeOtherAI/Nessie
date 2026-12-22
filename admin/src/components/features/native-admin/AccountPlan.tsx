import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  useDisconnectModelSubscription, useLinkModelSubscription, useModelSubscriptionProviders, useModelSubscriptions,
  useRefreshSubscriptionModels, type ModelSubscriptionProviderOption,
} from '../../../facades/subscriptions/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { openExternalAuthorizationUrl } from '../../../lib/open-external-url'
import { useDeviceSignIn } from '../../../pages/settings/connections/DeviceLinkDialog'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type PlanProps = AccountFrame & { subscriptionId: string; onGone: () => void }

export function AccountPlan({ subscriptionId, onGone, ...frame }: PlanProps) {
  const { t } = useTranslation('settingsConnections')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const subscriptions = useModelSubscriptions()
  const providers = useModelSubscriptionProviders()
  const disconnect = useDisconnectModelSubscription()
  const refresh = useRefreshSubscriptionModels()
  const [panel, show] = useState<'link' | 'disconnect'>()
  const subscription = subscriptions.data?.find(row => row.id === subscriptionId)
  const provider = providers.data?.providers.find(option => option.key === subscription?.provider)
  const items = [...frame.items]
  const pending = state(subscriptions, t('accountPage.loadError'), 'plans-')
  if (!subscription || pending) return <AdminContent {...frame} items={[...items, ...pending ?? []]} />
  const close = () => { if (!disconnect.isPending) show(undefined) }
  items.push({ id: 'models', kind: 'row', label: t('subscription.models'), detail: t('subscription.listingNotice') })
  if (subscription.error) items.push({ id: 'warning', kind: 'notice', label: subscription.error, tone: 'danger' })
  else if (subscription.models.length === 0) items.push({ id: 'empty', kind: 'empty', label: t('subscription.noModels') })
  for (const model of subscription.models) items.push({ id: 'model-' + model.model, kind: 'row', label: model.displayName,
    detail: [model.model, t(model.availability === 'listed' ? 'subscription.modelListed'
      : model.availability === 'unavailable' ? 'subscription.modelUnavailable' : 'subscription.modelUnverified'),
    model.description, model.accessReason].filter(Boolean).join('\n') })
  if (refresh.isError) items.push({ id: 'refresh-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(refresh.error, common('forms.actionFailed')) })
  items.push({ id: 'refresh', kind: 'button', label: t(refresh.isPending ? 'subscription.refreshingModels' : 'subscription.refreshModels'),
    disabled: refresh.isPending || subscription.status !== 'active', run: () => refresh.mutate(subscription.id) })
  if (provider) items.push({ id: 'link', kind: 'button', label: t('subscription.link'), run: () => show('link') })
  const label = t('subscription.disconnect')
  items.push({ id: 'disconnect', kind: 'button', danger: true, label, run: () => { disconnect.reset(); show('disconnect') } })
  if (provider && panel === 'link') return <LinkPlan {...frame} items={items} provider={provider}
    subscriptionId={subscriptionId} onClose={close} />
  if (panel !== 'disconnect') return <AdminContent {...frame} items={items} />
  const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: t('subscription.disconnectBody') }]
  if (disconnect.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(disconnect.error, common('forms.actionFailed')) })
  body.push({ id: 'confirm', kind: 'button', label, danger: true, disabled: disconnect.isPending,
    run: () => disconnect.mutate(subscription.id, { onSuccess: onGone }) },
  { id: 'cancel', kind: 'button', label: common('cancel'), disabled: disconnect.isPending, run: close })
  return <AdminContent {...frame} items={items} sheet={{ title: t('subscription.disconnectTitle',
    { provider: subscription.displayName }), items: body, close }} />
}

type LinkProps = AccountFrame & {
  provider: ModelSubscriptionProviderOption; onClose: () => void; subscriptionId?: string
}

export function LinkPlan(props: LinkProps) {
  return props.provider.authStrategy === 'oauth_device' ? <DeviceSignIn {...props} /> : <PlanKey {...props} />
}

function PlanKey({ provider, subscriptionId, onClose, ...frame }: LinkProps) {
  const { t } = useTranslation('settingsConnections')
  const link = useLinkModelSubscription()
  const [invalid, fail] = useState(false)
  const submit = (value: string) => {
    const apiKey = value.trim()
    fail(apiKey.length < 8)
    if (apiKey.length < 8) return
    link.mutate({ apiKey, provider: provider.key, ...(subscriptionId ? { subscriptionId } : {}) },
      { onSuccess: onClose })
  }
  const close = () => { if (!link.isPending) onClose() }
  return <AdminContent {...frame} sheet={{ title: t('subscription.linkTitle', { provider: provider.displayName }),
    close, items: [{ id: 'terms', kind: 'notice', label: provider.termsNote },
      { id: 'entry', form: 'link', kind: 'secret', label: t('subscription.keyLabel'), placeholder: t('subscription.pasteKey'),
        error: invalid || link.isError ? t('subscription.keyError') : undefined },
      { id: 'submit', form: 'link', kind: 'submit', primary: true, disabled: link.isPending,
        label: t(link.isPending ? 'subscription.checking' : 'subscription.link'), run: input => submit(input.entry!) },
      { id: 'cancel', kind: 'button', label: t('subscription.cancel'), disabled: link.isPending, run: close },
    ] }} />
}

function DeviceSignIn({ provider, subscriptionId, onClose, ...frame }: LinkProps) {
  const { t, phase, confirmLink, confirm, dismiss } = useDeviceSignIn({ provider, subscriptionId, onClose })
  const items: AdminItem[] = [{ id: 'terms', kind: 'notice', label: provider.termsNote }]
  const close = () => { if (!confirmLink.isPending) dismiss() }
  if (phase.kind === 'starting') items.push({ id: 'starting', kind: 'loading', label: t('device.starting') })
  else if (phase.kind === 'error') items.push({ id: 'error', kind: 'notice', label: phase.message, tone: 'danger' })
  else if (phase.kind === 'waiting') {
    const { verificationUriComplete, verificationUri, userCode } = phase.start
    items.push({ id: 'code', kind: 'code', sensitive: true, label: t('device.instructions'), value: userCode,
      copy: t('device.copyCode'), copied: t('device.copied') },
    { id: 'open', kind: 'button', label: t('device.openPage'), primary: true,
      run: () => void openExternalAuthorizationUrl(verificationUriComplete ?? verificationUri) },
    { id: 'caution', kind: 'notice', tone: 'warning', label: t('device.onlyStarted') })
  } else items.push({ id: 'identity', kind: 'row', label: t('device.signedInAs',
    { account: phase.accountLabel ?? phase.accountId }), detail: t('device.confirmOnly') },
  { id: 'confirm', kind: 'button', primary: true, disabled: confirmLink.isPending, run: () => void confirm(),
    label: t(confirmLink.isPending ? 'device.connecting' : 'device.yesConnect') })
  items.push({ id: 'cancel', kind: 'button', disabled: confirmLink.isPending,
    label: t(phase.kind === 'error' ? 'device.close' : 'send.cancel'), run: close })
  return <AdminContent {...frame} sheet={{ title: t('device.title', { provider: provider.displayName }), items, close }} />
}
