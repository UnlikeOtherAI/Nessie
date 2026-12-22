import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useState } from 'react'

import { useTranslation } from 'react-i18next'
import { ActionMenuButton } from '../../shared/ActionMenuButton'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'
import { ApplicationSummary } from './ApplicationSummary'

import { smsApplicationCancellable, useApplicationCancellation } from './useApplicationCancellation'
export { smsApplicationCancellable } from './useApplicationCancellation'

export const CancelApplicationDialog = ({ application, open, onClose }: {
  application: SmsApplication; open: boolean; onClose: () => void
}) => {
  const { t, message, error, pending, dismiss, cancel } = useApplicationCancellation(application, onClose)
  return <ConfirmDialog open={open} destructive title={t('cancelApplication')}
    body={<><p>{message}</p><SmsError error={error} /></>}
    confirmLabel={t('cancelApplication')} cancelLabel={t('keepApplication')} pending={pending}
    onCancel={dismiss} onConfirm={cancel} />
}

/**
 * The Applications list row's "⋯": the same Cancel application the application page offers, for a row that can
 * be cancelled. A click inside never opens the row.
 */
export const ApplicationRowMenu = ({ application }: { application: SmsApplication }) => {
  const { t } = useTranslation('sms')
  const [confirming, setConfirming] = useState(false)
  if (!smsApplicationCancellable(application)) return null
  return <span onClick={(event) => event.stopPropagation()}>
    <ActionMenuButton
      className={'inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] '
        + 'hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]'}
      items={[{ kind: 'item', id: 'cancel', label: t('cancelApplication'), destructive: true,
        onSelect: () => setConfirming(true) }]}
      label={t('applicationActions')}
    />
    <CancelApplicationDialog application={application} open={confirming} onClose={() => setConfirming(false)} />
  </span>
}

/** A cancelled application is read-only history; starting again opens a new one, prefilled, in Add number. */
export const CancelledApplication = ({ application, business }: {
  application: SmsApplication; business: SmsBusiness
}) => {
  const { t } = useTranslation('sms')
  const navigate = useOpenRoute()
  const action = useSmsAction()
  return <Section title={t('applicationCancelled')}>
    <p>{t('cancelledExplanation')}</p>
    <ApplicationSummary application={application} business={business} />
    <SmsError error={smsErrorMessage(action.error)} />
    <div><button type="button" className="admin-button admin-button-primary" disabled={action.isPending}
      onClick={() => action.mutate({ path: 'applications', body: { country: application.country,
        ...(business.name ? { businessId: business.id } : { newBusiness: true }) } }, { onSuccess: (result) => {
        if (result.id) void navigate('/admin/phone-numbers/new?' + new URLSearchParams({
          country: application.country, application: result.id, step: 'requirements' }).toString())
      } })}>{t('startNewApplication')}</button></div>
  </Section>
}
