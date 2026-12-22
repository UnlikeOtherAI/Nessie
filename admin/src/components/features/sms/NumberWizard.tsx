import { PhoneNumberType } from '@nessie/schemas'
import { numberUses, type NumberUse } from '../../../facades/sms/number-choice'
import { NumberEligibility } from './NumberEligibility'
import { NumberUseChoice } from './NumberUseChoice'
import { NumberCountryPicker } from './NumberCountryPicker'
import { smsCountryName } from '../../../facades/sms/display'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Notice } from '../../primitives/Notice'
import { Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useCountryNumberOffers, useSmsAction, useSmsCountries, useSmsCountry, useSmsDirectory } from '../../../facades/sms/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { SmsError, SmsLoading, SmsQuery } from './SmsPage'
import { NumberBusinessChoice } from './NumberBusinessChoice'
import { ApplicationStep } from './ApplicationStep'
import { NumberPurchase } from './NumberPurchase'
import { WizardActions, WizardFooter } from './WizardActions'

const steps = ['country', 'business', 'requirements', 'verification', 'review', 'chooseNumber'] as const
type Step = typeof steps[number]
/** Where a press has just sent the wizard, before the address and the data have caught up with it. */
type Pending = { step?: Step; application?: string }

/** Where an existing application for this business and country picks up. */
export const resumeStep = (status = 'draft') => status === 'approved' ? 'chooseNumber'
  : ['draft', 'rejected'].includes(status) ? 'requirements' : 'review'

export const useNumberWizard = () => {
  const { t, i18n } = useTranslation('sms')
  const directory = useSmsDirectory()
  const options = useSmsCountries()
  const action = useSmsAction()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const locale = i18n.resolvedLanguage
  const countries = [...options.data ?? []].sort((left, right) =>
    smsCountryName(left.country, locale).localeCompare(smsCountryName(right.country, locale), locale))
  const [country, selectCountry] = useTabParam('country', ['', ...countries.map((row) => row.country)], '',
    { clears: ['business', 'application', 'step', 'operation'] })
  // A press moves the wizard at once. The address follows in a router transition, which a busy page can hold
  // back for seconds, so the step and application it asked for are held here until the address agrees.
  const [pending, setPending] = useState<Pending | null>(null)
  const [preferredType, setPreferredType] = useState<PhoneNumberType>()
  const [preferredUse, setPreferredUse] = useState<NumberUse>()
  const [businessChoice, setBusinessChoice] = useState<string>()
  const setCountry = (next: string) => {
    setPending(null); setPreferredUse(undefined); setPreferredType(undefined); selectCountry(next)
  }
  const focus = useRef<HTMLDivElement>(null)
  const applicationId = pending?.application ?? params.get('application')
  const application = directory.data?.applications.find((row) => row.id === applicationId && row.country === country)
  const requestedStep = pending?.step ?? params.get('step') ?? 'country'
  const offers = useCountryNumberOffers(['country', 'chooseNumber', 'business'].includes(requestedStep)
    && !params.has('operation') ? country : '')
  const stock = offers.data?.numbers ?? []
  const resuming = requestedStep === 'chooseNumber'
  const currentUse = application && resuming
    ? numberUses(stock.filter((row) => row.numberType === application.numberType)).use : undefined
  const choice = numberUses(stock, preferredUse ?? currentUse)
  const types = PhoneNumberType.options.filter((type) => choice.numbers.some((row) => row.numberType === type))
  const wishedType = preferredType ?? application?.numberType
  const type = wishedType && types.includes(wishedType) ? wishedType : types[0]
  const requirements = useSmsCountry(type ? country : '', type)
  const selected = requirements.data
  const blocked = !type || !selected || ['unknown', 'unavailable'].includes(selected.state)
  const availableSteps = steps.filter((value) => (value !== 'verification'
    || (application && application.verification.state !== 'not-required'))
    && (value !== 'chooseNumber' || application?.status === 'approved'))
  const [urlStep, selectStep, rawStep] = useTabParam('step', availableSteps, 'country')
  const wanted = pending?.step ?? (steps.find((value) => value === rawStep) ?? 'country')
  // The step asked for needs data still on its way (a new application the directory has not read yet): wait for
  // it with a spinner rather than fall back to the first step.
  const loading = (!availableSteps.includes(wanted) || Boolean(applicationId && !application))
    && (pending !== null || directory.isFetching)
  const step: Step = availableSteps.includes(wanted) ? wanted : urlStep
  const setStep = (next: Step) => { setPending((current) => ({ ...current, step: next })); selectStep(next) }
  useEffect(() => {
    if (!pending) return
    const address = { step: params.get('step') ?? 'country', application: params.get('application') }
    if ((!pending.step || address.step === pending.step)
      && (!pending.application || address.application === pending.application)) setPending(null)
  }, [params, pending])
  const business = directory.data?.businesses.find((row) => row.id === application?.businessId)
  const usable = directory.data?.businesses.filter((row) => !row.archived && row.name) ?? []
  const previousBusiness = () => setStep(usable.length > 1 ? 'business' : 'country')
  const begin = (id: string, next: Step) => {
    setPending({ application: id, step: next })
    setParams((current) => {
      const updated = new URLSearchParams(current)
      updated.set('application', id)
      updated.set('step', next)
      return updated
    }, { replace: true, state: location.state })
  }
  // One business, or none, leaves nothing to decide: resume its application for this country or start one.
  const startFor = (businessId: string | null, numberType = type) => {
    if (!numberType) return
    const existing = directory.data?.applications.find((row) => row.country === country && row.numberType === numberType
      && row.status !== 'cancelled' && (businessId
      ? row.businessId === businessId
      : row.status === 'draft' && directory.data?.businesses.some((entry) => entry.id === row.businessId && !entry.name)))
    if (existing) { begin(existing.id, resumeStep(existing.status)); return }
    action.mutate({ path: 'applications', body: { country, numberType, ...(businessId ? { businessId } : { newBusiness: true }) } },
      { onSuccess: (result) => { if (result.id) begin(result.id, resumeStep(result.state)) } })
  }
  const applicantId = businessChoice ?? business?.id ?? params.get('business') ?? (usable.length === 1 ? usable[0]?.id : undefined)
  const applicant = usable.find((row) => row.id === applicantId)
  const approval = directory.data?.applications.find((row) => row.country === country && row.numberType === type
    && row.businessId === applicantId && row.status !== 'cancelled')
  const openPayment = directory.data?.numbers.some((number) => number.applicationId === application?.id
    && number.operation?.kind === 'acquire' && !['cancelled', 'succeeded', 'failed'].includes(number.operation.state))
  const nextCountry = () => startFor(applicant?.id ?? null)
  const { reset: resetAction } = action
  // A refusal belongs to the step it was pressed on.
  useEffect(() => {
    resetAction()
    focus.current?.focus(); focus.current?.scrollIntoView({ block: 'nearest' })
  }, [step, resetAction])
  return {
    t, countries, country, locale, stock, applicant, applicantId, setBusinessChoice, setCountry, step, setStep, usable,
    type,
    types, choice, setPreferredType, setPreferredUse, application, business, previousBusiness, startFor, nextCountry,
    loading, focus, directory, action, options, offers, requirements, selected, blocked, approval, openPayment, params,
  }
}

export const NumberWizard = ({ onClose }: { onClose: () => void }) => {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const {
    t, countries, country, locale, stock, applicant, applicantId, setBusinessChoice, setCountry, step, setStep, usable,
    type,
    types, choice, setPreferredType, setPreferredUse, application, business, previousBusiness, startFor, nextCountry,
    loading, focus, directory, action, options, offers, requirements, selected, blocked, approval, openPayment, params,
  } = useNumberWizard()
  const offerSelector = <>
    <NumberUseChoice use={choice.use} uses={choice.uses}
      unconfirmed={stock.some((row) => row.voice === null)} onChoose={setPreferredUse} />
    {choice.uses.length === 2 && !choice.uses.includes('callsAndTexts') && <p>{t('separateNumbers')}</p>}
    {offers.data?.incomplete && <p role="status">{t('inventoryIncomplete')}</p>}
    {!choice.uses.length && !offers.data?.incomplete && <p role="status">{t('noInventory')}</p>}
    {type && (types.length > 1
      ? <FormField label={t('numberType')}><Select value={type}
        onChange={(event) => setPreferredType(PhoneNumberType.parse(event.target.value))}>
        {types.map((entry) => <option key={entry} value={entry}>{t(`rentalType.${entry}`)}</option>)}
      </Select></FormField> : <p>{t(`rentalType.${type}`)}</p>)}
  </>
  const matching = choice.numbers.filter((row) => row.numberType === type)
  const sample = matching.slice(0, 3)
  const preview = sample.length > 0 && <Notice tone="info" size="sm" className="grid w-fit max-w-full gap-1">
    <p className="font-semibold">{t('previewNumbers')}</p>
    <ul className="grid gap-0.5 tabular-nums" aria-label={t('availableNumbers')}>
      {sample.map((row) => <li key={row.number}>{row.number}</li>)}</ul>
    <p>{t('numberPreview', { shown: sample.length, found: matching.length })}</p>
  </Notice>
  const error = smsErrorMessage(action.error)
  return <Dialog open onClose={onClose} size="lg" title={t('addNumber')} dismissDisabled={action.isPending}
    footer={<div ref={setFooter} />}>
    <WizardFooter.Provider value={footer}>
    <div className="grid min-w-0 gap-5" data-sms-wizard-step={step}>
      <div className="grid gap-1 outline-none empty:hidden" ref={focus} tabIndex={-1} aria-live="polite">
        {country ? <p className="text-sm text-[color:var(--tx2)]">{smsCountryName(country, locale)}</p> : null}
        {business?.name && !['country', 'business'].includes(step) && <p
          className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm"><span className="min-w-0 break-words">
          {t('applyingAs', { business: business.name })}</span>
          <button type="button" className="text-[color:var(--lnk)] hover:underline"
            onClick={() => setStep('business')}>{t('change')}</button></p>}
      </div>
      <SmsQuery query={options}>{() => <SmsQuery query={directory}>{() => loading ? <SmsLoading /> : <>
        {step === 'country' && <Section title={t('chooseCountry')} description={t('countryExplanation')}>
          <SmsError error={error} />
          <NumberCountryPicker countries={countries} country={country} applicant={applicant} onChoose={setCountry} />
          {usable.length > 0 && <FormField label={t('legalBusiness')}><Select value={applicantId ?? ''}
            onChange={(event) => setBusinessChoice(event.target.value)}>
            {!applicantId && <option value="">{t('selectBusiness')}</option>}
            {usable.map((row) => <option key={row.id} value={row.id}>{row.name}
              {row.country && ' · ' + smsCountryName(row.country, locale)}</option>)}
            <option value="new">{t('createNewBusiness')}</option>
          </Select></FormField>}
          {country && <SmsQuery query={offers}>{() => <>
            {offerSelector}
            {preview}
            {type && <SmsQuery query={requirements}>{() => selected && <NumberEligibility country={country}
              applicant={applicant} eligibility={selected} approval={approval} />}</SmsQuery>}
          </>}</SmsQuery>}
          <WizardActions busy={action.isPending}><button type="button" className="admin-button admin-button-secondary"
            onClick={onClose}>{t('cancel')}</button><button type="button" className="admin-button admin-button-primary"
            disabled={blocked || (usable.length > 0 && !applicant && applicantId !== 'new') || action.isPending}
            onClick={nextCountry}>{t('next')}</button></WizardActions>
        </Section>}
        {step === 'business' && (application || !blocked) && directory.data && <NumberBusinessChoice key={country}
          country={country} businesses={directory.data.businesses}
          applications={directory.data.applications.filter((row) =>
            row.numberType === (application?.numberType ?? type))}
          current={business ? business.name ? business.id : 'new' : undefined}
          onChoose={(id) => startFor(id, application?.numberType ?? type)} busy={action.isPending}
          error={error} onBack={() => setStep(application ? resumeStep(application.status) : 'country')} />}
        {!['country', 'business'].includes(step) && (!application || !business) && <>
          <p>{t('notFound')}</p><WizardActions onBack={() => setStep('country')}>{null}</WizardActions>
        </>}
        {application && business && !['country', 'business'].includes(step) && <>
          <ApplicationStep key={application.id} application={application} business={business} step={step}
            onStep={setStep} onDone={onClose} inWizard
            onBack={step === 'requirements' ? previousBusiness : () => setStep(step === 'verification'
              || application.verification.state === 'not-required' ? 'requirements' : 'verification')} />
          {application.status === 'approved' && step === 'chooseNumber' && <>
            {type && type !== application.numberType && !openPayment && !params.has('operation') ? <Section title={t('chooseNumber')}>
              {offerSelector}
              {preview}
              <SmsQuery query={requirements}>{() => selected && <NumberEligibility country={country}
                applicant={business} eligibility={selected} approval={directory.data?.applications.find((row) =>
                  row.businessId === business.id && row.numberType === type && row.country === country
                  && row.status !== 'cancelled')} />}</SmsQuery>
              <SmsError error={error} />
              <WizardActions onBack={() => setStep('country')} busy={action.isPending}>
                <button type="button" className="admin-button admin-button-primary" disabled={blocked || action.isPending}
                  onClick={() => startFor(business.id, type)}>{t('next')}</button>
              </WizardActions>
            </Section> : <NumberPurchase key={application.id} application={application} business={business}
              offerSelector={choice.use && type === application.numberType ? offerSelector : undefined}
              requestedUse={choice.use && type === application.numberType ? choice.use : undefined}
              onBack={() => setStep('country')} />}
          </>}
        </>}
      </>}</SmsQuery>}</SmsQuery>
    </div>
    </WizardFooter.Provider>
  </Dialog>
}
