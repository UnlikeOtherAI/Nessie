import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'
import type { SmsErrorDetail } from '../../../facades/sms/error-message'
import { WizardActions } from './WizardActions'

/** Asked only when there is a real choice: several businesses, or Change from "Applying as". */
export const NumberBusinessChoice = ({ country, businesses, applications, current, onChoose, onBack, busy, error }: {
  country: string; businesses: SmsBusiness[]; applications: SmsApplication[]; current?: string
  onChoose: (businessId: string | null) => void; onBack: () => void; busy: boolean; error?: SmsErrorDetail
}) => {
  const { t } = useTranslation('sms')
  const active = businesses.filter((business) => !business.archived && business.name)
  const approved = applications.filter((row) => row.country === country && row.status === 'approved'
    && active.some((business) => business.id === row.businessId))
  const [choice, setChoice] = useState(current ?? (approved.length === 1 ? approved[0]?.businessId ?? '' : ''))
  return <Section title={t('chooseBusiness')}>
    <SmsError error={error} />
    <FormField label={t('legalBusiness')}><Select value={choice} onChange={(event) => setChoice(event.target.value)}>
      <option value="">{t('selectBusiness')}</option>
      {active.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      <option value="new">{t('createNewBusiness')}</option>
    </Select></FormField>
    <WizardActions onBack={onBack} busy={busy}>
      <button type="button" className="admin-button admin-button-primary" disabled={!choice || busy}
        onClick={() => onChoose(choice === 'new' ? null : choice)}>{t('next')}</button>
    </WizardActions>
  </Section>
}
