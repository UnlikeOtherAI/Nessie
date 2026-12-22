import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { PricingProfile } from '../../../facades/usage/types'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { rate, useModelPricing } from '../../../components/features/usage/useModelPricing'
import { usePriceForm } from '../../../components/features/usage/usePriceForm'
import { AdminContent, useAdminList } from './AdminContent'

export default function Pricing({ publish }: AdminPublisher) {
  const { t, profiles, sync, reprice, remove, pendingDelete, setPendingDelete, dialog,
    openDialog, closeDialog, askDelete } = useModelPricing()
  const { state, footer } = useAdminList()
  const items: AdminItem[] = [
    { id: 'add', kind: 'button', label: t('pricing.addPrice'), primary: true, run: () => openDialog(null) },
    { id: 'sync', kind: 'button', label: t(sync.isPending ? 'pricing.updating' : 'pricing.updatePublished'),
      disabled: sync.isPending, run: () => sync.mutate() },
    { id: 'reprice', kind: 'row', label: t(reprice.isPending ? 'pricing.repricing' : 'pricing.reprice'),
      detail: t('pricing.repriceTitle'), run: reprice.isPending ? undefined : () => reprice.mutate() },
  ]
  if (sync.isSuccess) items.push({ id: 'published', kind: 'notice', tone: 'success',
    label: t('pricing.syncSuccess', { count: sync.data.publishedModels, added: sync.data.added,
      updated: sync.data.updated, ownerPriced: sync.data.ownerPriced, events: sync.data.repricedEvents }) })
  if (reprice.isSuccess) items.push({ id: 'repriced', kind: 'notice', label: [
    t('pricing.repriceSuccess', { events: reprice.data.updatedEvents }),
    reprice.data.unpricedPairs > 0 && t('pricing.unpriced', { count: reprice.data.unpricedPairs }),
  ].filter(Boolean).join(' ') })
  if (sync.isError || reprice.isError) items.push({ id: 'failure', kind: 'notice', tone: 'danger',
    label: sync.isError ? formErrorMessage(sync.error, t('pricing.syncFailed'))
      : formErrorMessage(reprice.error, t('pricing.repriceFailed')) })
  const pending = state(profiles.query, t('pricing.loadFailed'))
  if (pending) items.push(...pending)
  else {
    if (!profiles.items.length) items.push({ id: 'empty', kind: 'empty', label: t('pricing.noPrices') })
    profiles.items.forEach((row, index) => {
      const published = row.source === 'provider_default'
      const rates = [t('pricing.inputOutputRates', {
        input: rate(row.inputPerMillion), output: rate(row.outputPerMillion),
      })]
      for (const [key, value] of [
        ['cachedInputRate', row.cachedInputPerMillion], ['cachedOutputRate', row.cachedOutputPerMillion],
        ['cacheReadRate', row.cacheReadPerMillion], ['cacheWriteRate', row.cacheWritePerMillion],
      ] as const) if (value != null) rates.push(t(`pricing.${key}`) + ': ' + rate(value))
      const label = row.provider + ' · ' + (row.modelPattern === '*' ? t('pricing.everyModel') : row.modelPattern)
      items.push({ id: 'price-' + index, kind: 'row', label, meta: t(published ? 'pricing.publishedTitle' : 'pricing.ownPrices'),
        detail: rates.join('\n'), choices: published
          ? [{ id: 'override', label: t('pricing.setYourOwn'), run: () => openDialog(row) }]
          : remove.isPending ? undefined : [{ id: 'delete', label: t('delete'), danger: true, run: () => askDelete(row) }] })
    })
    items.push(...footer(profiles))
  }
  const screen = { title: t('pricing.title'), items, publish }
  if (dialog.open) return <PriceForm {...screen} key={dialog.serial}
    replacing={dialog.replacing} dismiss={closeDialog} />
  if (pendingDelete) {
    const close = () => { if (!remove.isPending) setPendingDelete(null) }
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: t('pricing.deleteBody') }]
    if (remove.isError) body.push({ id: 'failed', kind: 'notice', tone: 'danger',
      label: formErrorMessage(remove.error, t('pricing.deleteFailed')) })
    body.push({ id: 'confirm', kind: 'button', danger: true, disabled: remove.isPending, label: t('pricing.delete'),
      run: () => void remove.mutateAsync(pendingDelete.profileId).then(() => {
        remove.reset(); setPendingDelete(null); sync.mutate()
      }, () => undefined) },
    { id: 'cancel', kind: 'button', label: t('pricing.cancel'), disabled: remove.isPending, run: close })
    return <AdminContent {...screen} sheet={{ title: t('pricing.deleteTitle'), items: body, close }} />
  }
  return <AdminContent {...screen} />
}

function PriceForm({ replacing, dismiss, ...screen }: AdminPublisher & AdminScreen & {
  replacing: PricingProfile | null; dismiss: () => void
}) {
  const form = 'price'
  const model = usePriceForm(replacing, dismiss)
  const { t, provider, modelPattern, save, rateErrors } = model
  const close = () => { if (!save.isPending) dismiss() }
  const items: AdminItem[] = [
    { id: 'description', kind: 'notice', label: t('pricing.dialogDescription') },
    { id: 'provider', form, kind: 'field', value: provider, required: true, label: t('pricing.provider'),
      detail: t('pricing.providerHelp'), error: model.providerError },
    { id: 'modelPattern', form, kind: 'field', value: modelPattern, required: true, label: t('pricing.modelPattern'),
      detail: t('pricing.modelHelp'), error: model.modelPatternError },
    { id: 'currency', kind: 'notice', label: t('pricing.currencyTokens') },
  ]
  for (const id of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) {
    items.push({ id, form, kind: 'field', label: t(`pricing.${id}Rate`), error: rateErrors[id], value: model[id],
      placeholder: id === 'cacheRead' || id === 'cacheWrite' ? t('pricing.inputRate') : undefined })
  }
  if (save.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(save.error, t('pricing.saveFailed')) })
  items.push({ id: 'save', kind: 'submit', form, label: t(save.isPending ? 'pricing.saving' : 'pricing.save'),
    primary: true, disabled: save.isPending, run: values => model.submit({
      provider: values.provider!, modelPattern: values.modelPattern!, input: values.input!, output: values.output!,
      cacheRead: values.cacheRead!, cacheWrite: values.cacheWrite!,
    }) },
  { id: 'cancel', kind: 'button', label: t('pricing.cancel'), disabled: save.isPending, run: close })
  const title = t(replacing ? 'pricing.setYourOwn' : 'pricing.addPrice')
  return <AdminContent {...screen} sheet={{ title, items, close }} />
}
