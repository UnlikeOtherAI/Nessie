import { useTranslation } from 'react-i18next'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { Pill } from '../../primitives/Pill'

/** The number's owner, not its selected SMS or call responder. */
export const NumberScopePill = ({ number }: { number: Pick<SmsNumber,
  'personalOwnerSubject' | 'personalOwnerName'> }) => {
  const { t } = useTranslation('sms')
  return <Pill tone={number.personalOwnerSubject ? 'info' : 'muted'} uppercase={false}>
    {number.personalOwnerSubject
      ? t('numberPersonalOwner', { name: number.personalOwnerName ?? t('memberUnavailable') })
      : t('numberTeamOwner')}
  </Pill>
}
