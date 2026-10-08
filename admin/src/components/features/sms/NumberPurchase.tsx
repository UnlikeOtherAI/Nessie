import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction, useSmsInventory } from '../../../facades/sms/hooks'
import type { SmsApplication } from '../../../facades/sms/contracts'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'

export const NumberPurchase = ({ application, onBack, active = true }: {
  application: SmsApplication; onBack?: () => void; active?: boolean
}) => {
  const { t, i18n } = useTranslation('sms')
  const priceFormat = new Intl.NumberFormat(i18n.resolvedLanguage, {
    minimumFractionDigits: 2, maximumFractionDigits: 4,
  })
  const navigate = useNavigate()
  const inventory = useSmsInventory(application.id, application.status === 'approved')
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const action = useSmsAction()
  const formId = useId()
  if (application.status !== 'approved') return <p>{t('approvalBeforePurchase')}</p>
  return <Section title={t('chooseNumber')} description={t('inventoryExplanation')}>
    <SmsQuery query={inventory}>{() => <form id={formId} className="grid gap-5" onSubmit={(event) => {
      event.preventDefault()
      action.mutate({ path: 'applications/' + application.id + '/purchase', body: {
        number, name, description, quoteId: inventory.data?.quoteId, idempotencyKey,
      } }, { onSuccess: (result) => void navigate('/admin/phone-numbers/' + result.id) })
    }}>
      <FormField label={t('availableNumber')} required><Select required value={number}
        onChange={(event) => setNumber(event.target.value)}>
        <option value="">{t('selectNumber')}</option>
        {inventory.data?.numbers.filter((row) => row.mobile && row.sms).map((row) =>
          <option value={row.number} key={row.number}>{row.number} · {t('mobileSms')}</option>)}
      </Select></FormField>
      {inventory.data?.numbers.length === 0 && <p>{t('noInventory')}</p>}
      <FormField label={t('numberName')} required><Input value={name} required
        placeholder={t('nameExample')} onChange={(event) => setName(event.target.value)} /></FormField>
      <FormField label={t('description')}><Textarea value={description}
        onChange={(event) => setDescription(event.target.value)} /></FormField>
      <p className="font-medium">{t('individualNumberCharge')}</p>
      <p>{t('pricing', { price: inventory.data && priceFormat.format(inventory.data.monthlyPrice),
        currency: inventory.data?.currency,
        segment: inventory.data && priceFormat.format(inventory.data.segmentPrice) })}</p>
      <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={accepted}
        onChange={(event) => setAccepted(event.target.checked)} />{t('purchaseConsent')}</label>
      <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
      <WizardActions onBack={onBack} busy={action.isPending} active={active}>
        <button className="admin-button admin-button-primary" disabled={!number || !accepted || action.isPending}
          type="submit" form={formId}>{t('addSampleNumber')}</button>
      </WizardActions>
    </form>}</SmsQuery>
  </Section>
}
