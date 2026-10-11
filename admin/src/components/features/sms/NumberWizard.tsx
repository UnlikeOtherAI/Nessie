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
import { useTabParam } from '../../../navigation/useTabParam'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { SmsError, SmsQuery } from './SmsPage'
import { NumberBusinessChoice } from './NumberBusinessChoice'
import { ApplicationStep } from './ApplicationStep'
import { NumberPurchase } from './NumberPurchase'
import { WizardActions, WizardFooter } from './WizardActions'

const steps = ['country', 'business', 'requirements', 'verification', 'review', 'chooseNumber'] as const

export const NumberWizard = ({ onClose }: { onClose: () => void }) => {
  const isOperator = useIsSuperAdmin()
  const { t, i18n } = useTranslation('sms')
  const directory = useSmsDirectory()
  const options = useSmsCountries()
  const action = useSmsAction()
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const [params, setParams] = useSearchParams()
  const [country, setCountry] = useTabParam('country', ['', ...(options.data?.map((row) => row.country) ?? [])], '',
    { clears: ['business', 'application', 'step', 'operation'] })
  const focus = useRef<HTMLParagraphElement>(null)
  const requirements = useSmsCountry(country)
  const selected = requirements.data
  const blocked = !selected || ['unknown', 'unavailable'].includes(selected.state)
  const applicationId = params.get('application')
  const application = directory.data?.applications.find((row) => row.id === applicationId && row.country === country)
  const availableSteps = steps.filter((value) => (value !== 'verification'
    || (application && application.verification.state !== 'not-required'))
    && (value !== 'chooseNumber' || application?.status === 'approved'))
  const [step, setStep] = useTabParam('step', availableSteps, 'country')
  const business = directory.data?.businesses.find((row) => row.id === application?.businessId)
  const hasBusinesses = directory.data?.businesses.some((row) => !row.archived && row.name)
  const previousBusiness = () => setStep(hasBusinesses ? 'business' : 'country')
  const begin = (id: string, next: string) => setParams((current) => {
    const updated = new URLSearchParams(current)
    updated.set('application', id)
    updated.set('step', next)
    return updated
  }, { replace: true })
  const nextCountry = () => {
    if (hasBusinesses) { setStep('business'); return }
    const draft = directory.data?.applications.find((row) => row.country === country && row.status === 'draft')
    if (draft) { begin(draft.id, 'requirements'); return }
    action.mutate({ path: 'applications', body: { country, newBusiness: true } }, {
      onSuccess: (result) => { if (result.id) begin(result.id, 'requirements') },
    })
  }
  useEffect(() => { focus.current?.focus(); focus.current?.scrollIntoView({ block: 'nearest' }) }, [step])
  return <Dialog open onClose={onClose} size="lg" title={t('addNumber')} dismissDisabled={action.isPending}
    footer={<div ref={setFooter} />}>
    <WizardFooter.Provider value={footer}>
    <div className="grid gap-5" data-sms-wizard-step={step}>
      <p className="text-sm text-[color:var(--tx2)] outline-none" ref={focus} tabIndex={-1} aria-live="polite">
        {t('mobileSms')}{country ? ' · ' + smsCountryName(country, i18n.resolvedLanguage) : ''}
      </p>
      <SmsQuery query={options}>{() => <SmsQuery query={directory}>{() => <>
        {step === 'country' && <Section title={t('chooseCountry')} description={t('countryExplanation')}>
          <FormField label={t('numberCountry')}><Select value={country}
            onChange={(event) => setCountry(event.target.value)}>
            <option value="">{t('selectCountry')}</option>
            {options.data?.map((row) => <option key={row.country} value={row.country}>
              {smsCountryName(row.country, i18n.resolvedLanguage)}</option>)}
          </Select></FormField>
          {country && <SmsQuery query={requirements}>{() => selected && <><p className="text-sm">{selected.reason}</p>
            {isOperator && <a href={selected.source} target="_blank" rel="noreferrer" className="text-sm text-[color:var(--lnk)]">
              {t('countryRequirements')}</a>}</>}</SmsQuery>}
          <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
          <WizardActions><button type="button" className="admin-button admin-button-secondary" onClick={onClose}>
            {t('cancel')}</button><button type="button" className="admin-button admin-button-primary"
            disabled={blocked || action.isPending} onClick={nextCountry}>{t('next')}</button></WizardActions>
        </Section>}
        {step === 'business' && !blocked && directory.data && <NumberBusinessChoice key={country}
          country={country} businesses={directory.data.businesses} applications={directory.data.applications}
          applicationId={applicationId} onStart={begin} onBack={() => setStep('country')} />}
        {!['country', 'business'].includes(step) && (!application || !business) && <>
          <p>{t('notFound')}</p><WizardActions onBack={() => setStep('country')}>{null}</WizardActions>
        </>}
        {application && business && <>
          <ApplicationStep key={application.id} application={application} business={business} step={step}
            onStep={setStep} onDone={onClose}
            onBack={step === 'requirements' ? previousBusiness : () => setStep(step === 'verification'
              || application.verification.state === 'not-required' ? 'requirements' : 'verification')} />
          {application.status === 'approved' && <div hidden={step !== 'chooseNumber'}>
            <NumberPurchase key={application.id} application={application} business={business} onBack={previousBusiness}
              active={step === 'chooseNumber'} />
          </div>}
        </>}
      </>}</SmsQuery>}</SmsQuery>
    </div>
    </WizardFooter.Provider>
  </Dialog>
}
