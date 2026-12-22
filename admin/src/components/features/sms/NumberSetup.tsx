import { useNumberSetup } from './useNumberSetup'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { Section } from '../../shared/PageBody'
import { Icon } from '../../primitives/icons'
import { SmsError } from './SmsPage'

/** The selected team is already the person's choice. Setup asks no provider questions. */
export const NumberSetup = ({ number, teams }: {
  number: SmsNumber; teams: { id: string; name: string }[]
}) => {
  const { t, pending, error, run, needed } = useNumberSetup(number, teams)
  if (!needed) return null
  return <Section title={t('numberSetupTitle')} description={number.smsCapable ? t('numberSetupExplanation') : undefined}>
    <p role="status" className="flex items-center gap-2 text-sm"><Icon name="loader" size="sm"
      className={pending ? 'motion-safe:animate-spin' : undefined} />
      {t(!number.teamId ? 'assigningTeam' : 'settingUpMessaging')}</p>
    <SmsError error={error} />
    {!pending && error && <div><button type="button" className="admin-button admin-button-primary"
      onClick={run}>{t('continueSetup')}</button></div>}
  </Section>
}
