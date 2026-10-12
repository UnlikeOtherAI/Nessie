import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { smsCountryName } from '../../../facades/sms/display'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction, useSmsCountries, useSmsCountry, useSmsDirectory } from '../../../facades/sms/hooks'
import type { SmsApplication } from '../../../facades/sms/contracts'
import { useTabParam } from '../../../navigation/useTabParam'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { SmsError, SmsQuery } from './SmsPage'
import { NumberBusinessChoice } from './NumberBusinessChoice'
import { ApplicationStep } from './ApplicationStep'
import { NumberPurchase } from './NumberPurchase'
import { WizardActions, WizardFooter } from './WizardActions'

const steps = ['country', 'business', 'requirements', 'verification', 'review', 'chooseNumber', 'names'] as const

/** Where an existing application for this business and country picks up. */
const resumeStep = (application: SmsApplication) => application.status === 'approved' ? 'chooseNumber'
  : ['draft', 'rejected'].includes(application.status) ? 'requirements' : 'review'

export const NumberWizard = ({ onClose }: { onClose: () => void }) => {
  const isOperator = useIsSuperAdmin()
  const { t, i18n } = useTranslation('sms')
  const directory = useSmsDirectory()
  const options = useSmsCountries()
  const action = useSmsAction()
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const [params, setParams] = useSearchParams()
  const locale = i18n.resolvedLanguage
  const countries = [...options.data ?? []].sort((left, right) =>
    smsCountryName(left.country, locale).localeCompare(smsCountryName(right.country, locale), locale))
  const [country, setCountry] = useTabParam('country', ['', ...countries.map((row) => row.country)], '',
    { clears: ['business', 'application', 'step', 'operation'] })
  const focus = useRef<HTMLParagraphElement>(null)
  const requirements = useSmsCountry(country)
  const selected = requirements.data
  const blocked = !selected || ['unknown', 'unavailable'].includes(selected.state)
  const applicationId = params.get('application')
  const application = directory.data?.applications.find((row) => row.id === applicationId && row.country === country)
  const availableSteps = steps.filter((value) => (value !== 'verification'
    || (application && application.verification.state !== 'not-required'))
    && (!['chooseNumber', 'names'].includes(value) || application?.status === 'approved'))
  const [step, setStep] = useTabParam('step', availableSteps, 'country')
  const business = directory.data?.businesses.find((row) => row.id === application?.businessId)
  const usable = directory.data?.businesses.filter((row) => !row.archived && row.name) ?? []
  const previousBusiness = () => setStep(usable.length > 1 ? 'business' : 'country')
  const begin = (id: string, next: string) => setParams((current) => {
    const updated = new URLSearchParams(current)
    updated.set('application', id)
    updated.set('step', next)
    return updated
  }, { replace: true })
  // One business, or none, leaves nothing to decide: resume its application for this country or start one.
  const startFor = (businessId: string | null) => {
    const existing = directory.data?.applications.find((row) => row.country === country
      && row.status !== 'cancelled' && (businessId
      ? row.businessId === businessId
      : row.status === 'draft' && directory.data?.businesses.some((entry) => entry.id === row.businessId && !entry.name)))
    if (existing) { begin(existing.id, resumeStep(existing)); return }
    action.mutate({ path: 'applications', body: { country, ...(businessId ? { businessId } : { newBusiness: true }) } },
      { onSuccess: (result) => { if (result.id) begin(result.id, 'requirements') } })
  }
  const nextCountry = () => {
    if (usable.length > 1) setStep('business')
    else startFor(usable[0]?.id ?? null)
  }
  useEffect(() => { focus.current?.focus(); focus.current?.scrollIntoView({ block: 'nearest' }) }, [step])
  const error = smsErrorMessage(action.error)
  return <Dialog open onClose={onClose} size="lg" title={t('addNumber')} dismissDisabled={action.isPending}
    footer={<div ref={setFooter} />}>
    <WizardFooter.Provider value={footer}>
    <div className="grid min-w-0 gap-5" data-sms-wizard-step={step}>
      <div className="grid gap-1 outline-none" ref={focus} tabIndex={-1} aria-live="polite">
        <p className="text-sm text-[color:var(--tx2)]">
          {t('mobileSms')}{country ? ' · ' + smsCountryName(country, locale) : ''}</p>
        {business?.name && !['country', 'business'].includes(step) && <p
          className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm"><span className="min-w-0 break-words">
          {t('applyingAs', { business: business.name })}</span>
          <button type="button" className="text-[color:var(--lnk)] hover:underline"
            onClick={() => setStep('business')}>{t('change')}</button></p>}
      </div>
      <SmsQuery query={options}>{() => <SmsQuery query={directory}>{() => <>
        {step === 'country' && <Section title={t('chooseCountry')} description={t('countryExplanation')}>
          <SmsError error={error} />
          <FormField label={t('numberCountry')}><Select value={country}
            onChange={(event) => setCountry(event.target.value)}>
            <option value="">{t('selectCountry')}</option>
            {countries.map((row) => <option key={row.country} value={row.country}>
              {smsCountryName(row.country, locale)}</option>)}
          </Select></FormField>
          {country && <SmsQuery query={requirements}>{() => selected && <><p className="text-sm">{selected.reason}</p>
            {isOperator && <a href={selected.source} target="_blank" rel="noreferrer" className="text-sm text-[color:var(--lnk)]">
              {t('countryRequirements')}</a>}</>}</SmsQuery>}
          <WizardActions busy={action.isPending}><button type="button" className="admin-button admin-button-secondary"
            onClick={onClose}>{t('cancel')}</button><button type="button" className="admin-button admin-button-primary"
            disabled={blocked || action.isPending} onClick={nextCountry}>{t('next')}</button></WizardActions>
        </Section>}
        {step === 'business' && !blocked && directory.data && <NumberBusinessChoice key={country}
          country={country} businesses={directory.data.businesses} applications={directory.data.applications}
          current={business ? business.name ? business.id : 'new' : undefined} onChoose={startFor} busy={action.isPending}
          error={error} onBack={() => setStep(application ? resumeStep(application) : 'country')} />}
        {!['country', 'business'].includes(step) && (!application || !business) && <>
          <p>{t('notFound')}</p><WizardActions onBack={() => setStep('country')}>{null}</WizardActions>
        </>}
        {application && business && step !== 'business' && <>
          <ApplicationStep key={application.id} application={application} business={business} step={step}
            onStep={setStep} onDone={onClose} inWizard
            onBack={step === 'requirements' ? previousBusiness : () => setStep(step === 'verification'
              || application.verification.state === 'not-required' ? 'requirements' : 'verification')} />
          {application.status === 'approved' && <div hidden={step !== 'chooseNumber' && step !== 'names'}>
            <NumberPurchase key={application.id} application={application} business={business} onBack={previousBusiness}
              step={step === 'names' ? 'names' : 'chooseNumber'} onStep={setStep}
              active={step === 'chooseNumber' || step === 'names'} />
          </div>}
        </>}
      </>}</SmsQuery>}</SmsQuery>
    </div>
    </WizardFooter.Provider>
  </Dialog>
}
