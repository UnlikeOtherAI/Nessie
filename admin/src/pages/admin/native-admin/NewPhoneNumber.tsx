import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { smsCountryName } from '../../../facades/sms/display'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { useSmsStatus } from '../../../facades/sms/hooks'
import { smsDocumentLabel } from '../../../facades/sms/requirement-display'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { countryFeatureKeys } from '../../../components/features/sms/NumberCountryOption'
import { useNumberCountries } from '../../../components/features/sms/NumberCountryPicker'
import { useNumberEligibility } from '../../../components/features/sms/NumberEligibility'
import { resumeStep, useNumberWizard } from '../../../components/features/sms/NumberWizard'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { useSmsErrors } from './NumberRouting'
import { Application } from './PhoneApplication'
import { usePhoneCopy } from './PhoneNumbers'
import { PhonePurchase, numberUseItems } from './PhonePurchase'

type Wizard = ReturnType<typeof useNumberWizard>

export default function NewPhoneNumber({ publish }: AdminPublisher) {
  const { t } = useTranslation('sms')
  const admin = useIsOrganizationAdmin()
  const { me } = useAuthSession()
  const status = useSmsStatus()
  const { unconfigured } = usePhoneCopy()
  const { state } = useAdminList()
  const title = t('addNumber')
  const pending = state(status, t('loadFailed'))
  if (!admin || pending || !status.data?.configured) return <AdminContent publish={publish} title={title}
    items={!admin ? [{ id: 'denied', kind: 'empty', label: t('adminRequired') }] : pending ?? [unconfigured(false)]} />
  return <WizardPage key={[me?.user.id, me?.context.teamId].join('/')} publish={publish} />
}

function WizardPage({ publish }: AdminPublisher) {
  const model = useNumberWizard()
  const { t, options, directory, action, country, locale, loading, step, setStep, application, business,
    previousBusiness, type, openPayment, params } = model
  const navigation = usePhoneNavigation()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const errors = useSmsErrors()
  const close = () => {
    if (navigation) navigation.performRouteBack()
    else void open('/admin/phone-numbers', { replace: true })
  }
  const title = t('addNumber')
  const pending = state(options, t('loadFailed')) ?? state(directory, t('loadFailed'))
  if (loading || pending) return <AdminContent publish={publish} title={title}
    items={pending ?? [{ id: 'loading', kind: 'loading' }]} />
  const items: AdminItem[] = [{ id: 'lead', kind: 'row',
    label: country ? smsCountryName(country, locale) : t('chooseCountry'), detail: t('help.wizard') }]
  if (smsReviewEnabled) items.push({ id: 'sample', kind: 'notice', label: t('sampleData') + '\n' + t('sampleExplanation') })
  items.push(...errors('wizard-error', smsErrorMessage(action.error)))
  const frame = { title, items, publish }
  if (step === 'country') return <Country {...frame} model={model} close={close} />
  if (step === 'business' && (application || !model.blocked)) return <Business {...frame} model={model} />
  const back = () => setStep('country')
  if (!application || !business) return <AdminContent {...frame} items={[...items,
    { id: 'missing', kind: 'notice', label: t('notFound') }, { id: 'back', kind: 'button', label: t('back'), run: back }]} />
  if (business.name) items.push({ id: 'change', kind: 'row', label: t('applyingAs', { business: business.name }),
    detail: t('change'), run: () => setStep('business') })
  if (step === 'chooseNumber' && application.status === 'approved') {
    if (type && type !== application.numberType && !openPayment && !params.has('operation')) {
      return <Offers {...frame} model={model} changing />
    }
    return <PhonePurchase {...frame} key={application.id} context={{ application, business, onBack: back,
      requestedUse: type === application.numberType ? model.choice.use : undefined }}
      offers={model.choice.use && type === application.numberType ? offerItems(model) : undefined} />
  }
  const onBack = step === 'requirements' ? previousBusiness
    : () => setStep(step === 'verification' || application.verification.state === 'not-required'
      ? 'requirements' : 'verification')
  return <Application key={application.id} {...frame}
    context={{ application, business, step, onStep: setStep, onBack, onDone: close, inWizard: true }} />
}

type Props = AccountFrame & { model: Wizard }

function businesses(model: Wizard, selected: string, choose: (id: string) => void): AdminItem {
  const { t, usable, locale } = model
  return { id: 'business', kind: 'select', selected, label: t('legalBusiness'),
    choices: [{ id: '', label: t('selectBusiness'), run: () => choose('') },
      ...usable.map(row => ({ id: row.id,
        label: [row.name, row.country && smsCountryName(row.country, locale)].filter(Boolean).join(' · '),
        run: () => choose(row.id) })),
      { id: 'new', label: t('createNewBusiness'), run: () => choose('new') }] }
}

function Business({ model, ...frame }: Props) {
  const { business, application, action, setStep, startFor, type, t, usable, directory, country } = model
  const approved = directory.data?.applications.filter(row => row.country === country && row.status === 'approved'
    && row.numberType === (application?.numberType ?? type) && usable.some(entry => entry.id === row.businessId))
  const [choice, choose] = useState(business ? business.name ? business.id : 'new'
    : approved?.length === 1 ? approved[0]!.businessId : '')
  return <AdminContent {...frame} items={[...frame.items, businesses(model, choice, choose),
    { id: 'back', kind: 'button', label: t('back'), disabled: action.isPending,
      run: () => setStep(application ? resumeStep(application.status) : 'country') },
    { id: 'next', kind: 'button', primary: true, label: t('next'), disabled: !choice || action.isPending,
      run: () => startFor(choice === 'new' ? null : choice, application?.numberType ?? type) }]} />
}

function Country({ model, close, ...frame }: Props & { close: () => void }) {
  const { t, countries, country, applicant, applicantId, setCountry, usable, setBusinessChoice, action } = model
  const { t: common } = useTranslation('common')
  const { setOpen, open, query, setQuery, all, setAll, setWanted, setReadCount, rows, summaries, checking, more } =
    useNumberCountries({ countries, country, applicant, onChoose: setCountry })
  const items: AdminItem[] = [...frame.items, { id: 'country', kind: 'row', label: t('chooseCountry'),
    detail: t('countryExplanation'), run: () => setOpen(true) }]
  if (usable.length) items.push(businesses(model, applicantId ?? '', setBusinessChoice))
  items.push({ id: 'cancel', kind: 'button', label: t('cancel'), disabled: action.isPending, run: close })
  if (open) {
    const reset = () => { setWanted(6); setReadCount(6) }
    const dismiss = () => { setOpen(false); setQuery(null); reset() }
    const body: AdminItem[] = [
      { id: 'search', kind: 'field', form: 'search', label: t('countryPicker.search'), value: query ?? '',
        run: input => { setQuery(input.search!); reset() } },
      { id: 'all', kind: 'switchRow', checked: all, label: t('countryPicker.showAll'),
        run: () => { setAll(!all); reset() } },
    ]
    for (const row of rows) body.push({ id: row.code, kind: 'row', label: row.name,
      detail: [row.features.map(feature => t(countryFeatureKeys[feature])).join(', '), row.detail].filter(Boolean).join(' · '),
      run: () => { setCountry(row.code); dismiss() } })
    const failed = summaries.filter(entry => entry.isError)
    if (checking) body.push({ id: 'checking', kind: 'loading', label: t('countryPicker.checking') })
    else if (!rows.length) body.push({ id: 'empty', kind: 'empty',
      label: t(failed.length || summaries.some(entry => entry.data?.incomplete)
        ? 'countryPicker.unconfirmed' : 'countryPicker.empty') })
    if (failed.length) body.push({ id: 'retry', kind: 'button', label: common('retry'),
      run: () => { for (const result of failed) void result.refetch() } })
    if (more) body.push({ id: 'more', kind: 'button', disabled: checking, label: t('countryPicker.more'),
      run: () => { setWanted(n => n + 6); setReadCount(n => n + 6) } })
    body.push({ id: 'dismiss', kind: 'button', label: t('cancel'), run: dismiss })
    return <AdminContent {...frame} items={items} sheet={{ title: t('chooseCountry'), items: body, close: dismiss }} />
  }
  if (!country) return <AdminContent {...frame} items={items} />
  return <Offers {...frame} model={model} items={items} />
}

function offerItems(model: Wizard) {
  const { choice, type, types, t, stock, setPreferredUse, offers, setPreferredType } = model
  const items = numberUseItems(t, choice.use, choice.uses, stock.some(row => row.voice === null), setPreferredUse)
  if (choice.uses.length === 2 && !choice.uses.includes('callsAndTexts')) {
    items.push({ id: 'separate', kind: 'notice', label: t('separateNumbers') })
  }
  if (offers.data?.incomplete) items.push({ id: 'incomplete', kind: 'notice', label: t('inventoryIncomplete') })
  else if (!choice.uses.length) items.push({ id: 'none', kind: 'empty', label: t('noInventory') })
  if (type) items.push({ id: 'type', kind: 'select', selected: type, label: t('numberType'),
    choices: types.map(id => ({ id, label: t(`rentalType.${id}`), run: () => setPreferredType(id) })) })
  return items
}

function Offers({ model, changing = false, ...frame }: Props & { changing?: boolean }) {
  const { t, offers, type, requirements, selected, applicantId, usable, nextCountry, startFor, business,
    choice, action, blocked, setStep } = model
  const { state } = useAdminList()
  const items = [...frame.items]
  const pending = state(offers, t('loadFailed'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  items.push(...offerItems(model))
  const matching = choice.numbers.filter(row => row.numberType === type)
  if (matching.length) items.push({ id: 'preview', kind: 'row', label: t('previewNumbers'),
    detail: matching.slice(0, 3).map(row => row.number).join('\n'),
    meta: t('numberPreview', { shown: Math.min(matching.length, 3), found: matching.length }) })
  if (changing) items.push({ id: 'back', kind: 'button', label: t('back'), run: () => setStep('country') })
  const loading = type && state(requirements, t('loadFailed'))
  if (loading) return <AdminContent {...frame} items={[...items, ...loading]} />
  if (!type || !selected) return <AdminContent {...frame} items={items} />
  const next: AdminItem = { id: 'next', kind: 'button', primary: true, label: t('next'),
    disabled: blocked || action.isPending || (!changing && !!usable.length && !model.applicant && applicantId !== 'new'),
    run: changing && business ? () => startFor(business.id, type) : nextCountry }
  return <Eligibility {...frame} items={items} model={model} next={next} changing={changing} />
}

function Eligibility({ model, next, changing, ...frame }: Props & { next: AdminItem; changing: boolean }) {
  const { country, selected, locale, business, directory, type } = model
  const applicant = changing ? business : model.applicant
  const approval = changing ? directory.data?.applications.find(row => row.country === country
    && row.numberType === type && row.businessId === business?.id && row.status !== 'cancelled') : model.approval
  const { t, policy, status, addressMessage, docs } = useNumberEligibility({
    country, eligibility: selected!, applicant, approval,
  })
  const place = policy === 'worldwide' && applicant?.country ? applicant.country : country
  const items: AdminItem[] = [...frame.items, { id: 'eligibility', kind: 'row', label: t(`status.${status}`),
    detail: addressMessage ? t(addressMessage, { country: smsCountryName(place, locale) })
      : policy === 'locality' ? t('areaAddressRequired')
        : policy === 'unknown' && status !== 'approved' ? t('unknownAddressRule') : undefined }]
  for (const doc of docs) items.push({ id: 'doc-' + doc.key, kind: 'row',
    label: smsDocumentLabel(doc, t, locale) || doc.label, detail: doc.hint || undefined })
  items.push({ id: 'source', kind: 'row', label: t('countryRequirements'),
    run: () => void openExternalUrl(selected!.source) }, next)
  return <AdminContent {...frame} items={items} />
}
