import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'
import { ApplicationSummary } from './ApplicationSummary'
import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { Icon } from '../../primitives/icons'

const underReview = ['pending', 'reviewing', 'provisional']
const running = ['pending', 'dispatching', 'uncertain']

/** An application can be cancelled while no number holds it and nothing is still running on it. */
export const smsApplicationCancellable = (application: SmsApplication) => application.status !== 'cancelled'
  && !application.numberId && !(application.operation && running.includes(application.operation.state))

const refusal = (error: unknown) => error instanceof ApiClientError
  ? error.code === 'APPLICATION_IN_USE' ? 'cancelApplicationInUse'
    : error.code === 'APPLICATION_OPERATION_PENDING' ? 'cancelApplicationPending' : null : null

export const CancelApplicationDialog = ({ application, open, onClose }: {
  application: SmsApplication; open: boolean; onClose: () => void
}) => {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  const known = refusal(action.error)
  return <ConfirmDialog open={open} destructive title={t('cancelApplication')}
    body={<><p>{t(underReview.includes(application.status) ? 'cancelApplicationReviewing' : 'cancelApplicationConfirm')}</p>
      <SmsError error={!action.error ? undefined : known ? t(known)
        : formErrorMessage(action.error, action.error.message)} /></>}
    confirmLabel={t('cancelApplication')} cancelLabel={t('keepApplication')} pending={action.isPending}
    onCancel={() => { action.reset(); onClose() }}
    onConfirm={() => action.mutate({ path: 'applications/' + application.id + '/cancel',
      body: { revision: application.revision } }, { onSuccess: onClose })} />
}

/**
 * The Applications list row's "⋯": the same Cancel application the application page offers, for a row that can
 * be cancelled. A click inside never opens the row.
 */
export const ApplicationRowMenu = ({ application }: { application: SmsApplication }) => {
  const { t } = useTranslation('sms')
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement>(null)
  const [confirming, setConfirming] = useState(false)
  if (!smsApplicationCancellable(application)) return null
  return <span onClick={(event) => event.stopPropagation()}>
    <button ref={button} type="button" aria-label={t('applicationActions')} aria-haspopup="menu"
      className={'inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] '
        + 'hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]'}
      onClick={(event) => menu.openFor(event.currentTarget)}><Icon name="ellipsis" size="sm" /></button>
    <ContextMenu anchor={menu.anchor} label={t('applicationActions')} onClose={menu.close} returnFocusRef={button}
      items={[{ kind: 'item', id: 'cancel', label: t('cancelApplication'), destructive: true,
        onSelect: () => setConfirming(true) }]} />
    <CancelApplicationDialog application={application} open={confirming} onClose={() => setConfirming(false)} />
  </span>
}

/** A cancelled application is read-only history; starting again opens a new one, prefilled, in Add number. */
export const CancelledApplication = ({ application, business }: {
  application: SmsApplication; business: SmsBusiness
}) => {
  const { t } = useTranslation('sms')
  const navigate = useNavigate()
  const action = useSmsAction()
  return <Section title={t('applicationCancelled')}>
    <p>{t('cancelledExplanation')}</p>
    <ApplicationSummary application={application} business={business} />
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
    <div><button type="button" className="admin-button admin-button-primary" disabled={action.isPending}
      onClick={() => action.mutate({ path: 'applications', body: { country: application.country,
        ...(business.name ? { businessId: business.id } : { newBusiness: true }) } }, { onSuccess: (result) => {
        if (result.id) void navigate('/admin/phone-numbers/new?' + new URLSearchParams({
          country: application.country, application: result.id, step: 'requirements' }).toString())
      } })}>{t('startNewApplication')}</button></div>
  </Section>
}
