import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { z } from 'zod'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsDocumentMatches } from '../../../facades/sms/documents'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { useSmsAction, useSmsDirectory, useSmsStatus } from '../../../facades/sms/hooks'
import { smsDocumentLabel, smsNeedsRegisteredCountry, smsRequirementLabel, smsRequirementOptions,
  smsVisibleRequirements } from '../../../facades/sms/requirement-display'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { RedirectRoute } from '../../../navigation/RedirectRoute'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useApplicationStep, type ApplicationProps } from '../../../components/features/sms/ApplicationStep'
import { smsApplicationCancellable } from '../../../components/features/sms/useApplicationCancellation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { useSmsErrors } from './NumberRouting'
import { NumberOperation } from './PhoneNumber'
import { CancelApplication, usePhoneCopy } from './PhoneNumbers'
import { PhoneRequirements } from './PhoneRequirements'

const steps = ['requirements', 'verification', 'review', 'chooseNumber'] as const

export default function PhoneApplication({ publish }: AdminPublisher) {
  const { t } = useTranslation('sms')
  const canManage = useIsOrganizationAdmin()
  const status = useSmsStatus()
  const { state } = useAdminList()
  const { country, unconfigured } = usePhoneCopy()
  const applicationId = useLocation().pathname.split('/').at(-1)
  const directory = useSmsDirectory()
  const application = directory.data?.applications.find(row => row.id === applicationId)
  const business = directory.data?.businesses.find(row => row.id === application?.businessId)
  const options = steps.filter(value => (value !== 'verification' || application?.verification.state !== 'not-required')
    && (value !== 'chooseNumber' || application?.status === 'approved'))
  const [step, onStep] = useTabParam('step', options, 'requirements')
  const [cancel, ask] = useState(false)
  const pending = state(status, t('loadFailed')) ?? (!status.data?.configured ? [unconfigured(false)]
    : state(directory, t('loadFailed')))
  if (!canManage || pending || !business || !application) return <AdminContent publish={publish} title={t('application')}
    items={!canManage ? [{ id: 'denied', kind: 'empty', label: t('adminRequired') }]
      : pending ?? [{ id: 'missing', kind: 'empty', label: t('notFound') }]} />
  if (step === 'chooseNumber' && application.status === 'approved') return <RedirectRoute
    to={'/admin/phone-numbers/new?' + new URLSearchParams({ country: application.country, business: business.id,
      application: application.id, step })} />
  const title = country(application.country) + ' · ' + t(`rentalType.${application.numberType}`)
  const items: AdminItem[] = [{ id: 'status', kind: 'row', label: business.name || t('businessDetailsNeeded'),
    meta: t(`status.${application.status}`), detail: t('help.wizard') }]
  const frame = { title, publish, items }
  if (application.status === 'cancelled') return <Cancelled {...frame} application={application} business={business} />
  items.push({ id: 'steps', kind: 'tabs', label: t('setupSteps'), selected: step,
    choices: options.map((id, i) => ({ id, label: (i + 1) + '. ' + t(id === 'verification' ? 'verificationTitle' : id),
      run: () => onStep(id) })) })
  if (smsApplicationCancellable(application)) {
    items.push({ id: 'cancel', kind: 'button', label: t('cancelApplication'), danger: true, run: () => ask(true) })
    if (cancel) return <CancelApplication {...frame} application={application} close={() => ask(false)} />
  }
  return <Application {...frame} key={application.id} context={{ application, business, step, onStep }} />
}

type Details = { application: SmsApplication; business: SmsBusiness }

function useSummary({ application, business }: Details) {
  const { t, i18n } = useTranslation('sms')
  const { country } = usePhoneCopy()
  const items: AdminItem[] = []
  if (smsNeedsRegisteredCountry(application) && business.country) {
    items.push({ id: 'registered', kind: 'row', label: t('registeredIn'), detail: country(business.country) })
  }
  for (const requirement of smsVisibleRequirements(application, application.fields)) {
    const id = 'answer-' + requirement.key
    const value = application.fields[requirement.key]
    if (requirement.type !== 'document') {
      if (value) items.push({ id, kind: 'row', label: smsRequirementLabel(requirement, t),
        detail: smsRequirementOptions(requirement, t).find(entry => entry.value === value)?.label ?? value })
      continue
    }
    const doc = business.documents.find(row => smsDocumentMatches(requirement, row.kind)
      && application.documentIds.includes(row.id))
    const fields = requirement.documentTypes.find(row => row.value === doc?.kind)?.fields ?? []
    const addresses = fields.filter(field => field.type === 'address').flatMap(field => {
      const ids = doc?.attributes[field.key]
      return Array.isArray(ids) ? business.addresses.filter(row => ids.includes(row.id)) : []
    })
    const label = smsDocumentLabel(requirement, t, i18n.resolvedLanguage)
    items.push({ id, kind: 'row', label, detail: [doc?.name !== label && doc?.name,
      ...addresses.map(row => [row.street, row.city, row.postalCode, country(row.country)].filter(Boolean).join(', '))]
      .filter(Boolean).join('\n') })
  }
  if (application.contactEmail) items.push({ id: 'contact-email', kind: 'row',
    label: t('applicationContactEmail'), detail: application.contactEmail })
  return items
}

function Cancelled({ application, business, ...frame }: AccountFrame & Details) {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  const errors = useSmsErrors()
  const open = useOpenRoute()
  const items: AdminItem[] = [...frame.items, { id: 'cancelled', kind: 'row', label: t('applicationCancelled'),
    detail: t('cancelledExplanation') }, ...useSummary({ application, business }),
  ...errors('failed', smsErrorMessage(action.error)), { id: 'new', kind: 'button', primary: true,
    label: t('startNewApplication'), disabled: action.isPending, run: () => action.mutate({
      path: 'applications', body: { country: application.country, ...(business.name
        ? { businessId: business.id } : { newBusiness: true }) },
    }, { onSuccess: result => {
      if (result.id) void open('/admin/phone-numbers/new?' + new URLSearchParams({ country: application.country,
        application: result.id, step: 'requirements' }))
    } }) }]
  return <AdminContent {...frame} items={items} />
}

export function Application({ context, ...frame }: AccountFrame & { context: ApplicationProps }) {
  const { application, business, step, onStep, onBack, onDone } = context
  const { t, action, contactEmail, contactEmailError, setContactEmailError, draft, editable, verified,
    statusExplanation, reviewTitle, submit } = useApplicationStep(context)
  const { country } = usePhoneCopy()
  const summary = useSummary({ application: editable ? { ...application, contactEmail: null } : application, business })
  const errors = useSmsErrors()
  const items = [...frame.items]
  const op = application.operation
  const busy = action.isPending || draft.saving
  const back: AdminItem = { id: 'back', kind: 'button', label: t('back'), disabled: busy,
    run: () => { if (onBack) void draft.run(async () => onBack()).catch(() => undefined) } }
  const done: AdminItem[] = onDone ? [{ id: 'done', kind: 'button', label: t('done'), run: onDone }] : []
  if (op && ['pending', 'dispatching', 'uncertain'].includes(op.state)) {
    items.push({ id: 'interrupted', kind: 'notice', label: t(op.state === 'uncertain' ? 'applicationSubmissionUnconfirmed'
      : op.state === 'pending' ? 'applicationSubmissionInterrupted' : 'applicationSubmissionInProgress') })
    if (onBack) items.push(back)
    return <NumberOperation {...frame} items={[...items, ...done]} operation={op} />
  }
  if (step === 'requirements' && editable) return <PhoneRequirements {...frame}
    context={{ application, business, draft, onBack,
      onSaved: () => onStep(application.verification.state === 'not-required' ? 'review' : 'verification') }} />
  if (onBack) items.push(back)
  if (step === 'requirements') {
    items.push({ id: 'submitted', kind: 'row', label: t('submittedDetails'), detail: t(statusExplanation) }, ...summary,
      { id: 'next', kind: 'button', primary: true,
        label: t(onBack ? 'next' : application.status === 'approved' ? 'chooseNumber' : 'checkStatus'),
        run: () => onStep(application.status === 'approved' ? 'chooseNumber' : 'review') })
    return <AdminContent {...frame} items={items} />
  }
  if (step === 'verification') return <Verification {...frame} items={items} context={context} verified={verified} />
  items.push({ id: 'review', kind: 'row', label: t(reviewTitle), detail: editable
    ? t('reviewOutcome', { country: country(application.country) }) : t(statusExplanation) },
  ...errors('error', draft.error ?? smsErrorMessage(action.error)))
  if (editable) items.push(...summary, { id: 'email', form: 'contact', kind: 'field', label: t('applicationContactEmail'),
    value: contactEmail, required: true, detail: t('applicationContactEmailHelp'), error: contactEmailError,
    run: input => { draft.setContactEmail(input.email!); setContactEmailError(undefined) } })
  if (application.verification.state !== 'not-required' && application.status !== 'expired') {
    items.push({ id: 'verification', kind: 'row', label: t('verificationTitle'),
      meta: t(`status.${application.verification.state}`) })
  }
  application.history.forEach((event, index) => items.push({ id: 'event-' + index, kind: 'row',
    label: t(`status.${event.status}`), detail: event.detail, meta: new Date(event.at).toLocaleString() }))
  if (editable) {
    items.push({ id: 'saved', kind: 'notice', label: t(draft.saving ? 'saving'
      : draft.dirty || draft.error ? 'draftOnDevice' : 'draftSaved') })
    if (draft.error) items.push({ id: 'retry-save', kind: 'button', label: t('retrySave'), disabled: busy,
      run: () => void draft.run(async row => row).catch(() => undefined) })
    items.push({ id: 'submit', kind: 'button', primary: true, disabled: busy || !verified,
      label: t(smsReviewEnabled ? 'submitApplication' : 'liveSubmitApplication'),
      run: () => submit(!z.string().email().safeParse(contactEmail.trim()).success) })
  } else {
    const approved = application.status === 'approved'
    items.push({ id: 'next', kind: 'button', label: t(approved ? 'chooseNumber' : 'checkStatus'),
      disabled: busy, primary: approved, run: () => approved ? onStep('chooseNumber')
        : action.mutate({ path: 'applications/' + application.id + '/refresh' }) }, ...done)
  }
  if (op) return <NumberOperation {...frame} items={items} operation={op} />
  return <AdminContent {...frame} items={items} />
}

function Verification({ context, verified, ...frame }: AccountFrame & {
  context: ApplicationProps; verified: boolean
}) {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  const errors = useSmsErrors()
  const { application, onBack, onStep } = context
  const { verification, id, revision } = application
  const { state, url, expiresAt, qrImage } = verification
  const path = 'applications/' + id
  const items: AdminItem[] = [...frame.items, { id: 'verify', kind: 'row', label: t('verifyIdentity'),
    detail: t('verificationExplanation'), meta: t(`status.${state}`) }]
  if (smsReviewEnabled && !verified) items.push({ id: 'mock', kind: 'notice', label: t('verification.mock') })
  const detail = state === 'expired' ? t('verification.expired')
    : state === 'unavailable' ? t('verification.unavailable') : verification.detail
  if (detail) items.push({ id: 'detail', kind: 'notice', label: detail })
  if (['required', 'waiting'].includes(state)) items.push({ id: 'instructions', kind: 'notice',
    label: [t('verification.prepare'), t('verification.open'), t('verification.complete'), t('verification.return')].join('\n') })
  if (state === 'waiting' && url) {
    items.push({ id: 'open', kind: 'row', label: t('openThisDevice'), run: () => void openExternalUrl(url),
      detail: t('verification.expires', { time: expiresAt ? new Date(expiresAt).toLocaleTimeString() : '' }) })
    if (qrImage && /^data:image\/png;base64,[\w+/=]+$/.test(qrImage)) {
      items.push({ id: 'qr', kind: 'row', label: t('verification.qrAlt') },
        { id: 'image', kind: 'mailBody', value: '', html: '<img width="200" src="' + qrImage + '">', checked: false })
    }
  }
  if (['required', 'expired', 'failed'].includes(state)) items.push({ id: 'start', kind: 'button', primary: true,
    label: t(state === 'required' ? 'startVerification' : 'restartVerification'), disabled: action.isPending,
    run: () => action.mutate({ path: path + '/verification', body: { revision } }) })
  if (['waiting', 'submitted'].includes(state)) items.push({ id: 'check', kind: 'button', label: t('checkStatus'),
    disabled: action.isPending, run: () => action.mutate({ path: path + '/refresh' }) })
  items.push(...errors('error', smsErrorMessage(action.error)), { id: 'next', kind: 'button', primary: true,
    label: t(onBack ? 'next' : 'continue'), disabled: !verified, run: () => onStep('review') })
  return <AdminContent {...frame} items={items} />
}
