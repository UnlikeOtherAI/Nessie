import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { WhatsAppConnectInputSchema, type WhatsAppConnectInput } from '@nessie/schemas'
import { useBeginWhatsAppConnection, useWhatsAppConnection, useWhatsAppConnectionAction,
  useWhatsAppConnections } from '../../../facades/comms/whatsapp'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../../../lib/team-content-context'
import { assignExternalAuthorizationUrl, openExternalAuthorizationUrl } from '../../../lib/open-external-url'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { Notice } from '../../primitives/Notice'

export const WhatsAppConnectForm = ({ onBack, onSession, onConnected, sessionId, initialNumber = '' }: {
  onBack: () => void; onSession: (id: string) => Promise<void>; onConnected: (endpointId: string) => void
  sessionId: string | null; initialNumber?: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const context = useTeamContentContext()
  const begin = useBeginWhatsAppConnection()
  const connection = useWhatsAppConnection(sessionId)
  const action = useWhatsAppConnectionAction()
  const connections = useWhatsAppConnections(!sessionId)
  const [phoneNumber, setPhoneNumber] = useState(initialNumber)
  const [displayName, setDisplayName] = useState('')
  const [newNumber, setNewNumber] = useState(Boolean(initialNumber))
  const [pendingId, setPendingId] = useState('')
  const [invalid, setInvalid] = useState({ phone: false, name: false })
  const [openingError, setOpeningError] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const idempotencyKey = useRef(crypto.randomUUID())
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const attempts = useRef(new Set<string>())
  const { mutate } = action
  const current = connection.data
  const authorityRequired = current?.failureCode === 'authority_required'
    || action.error instanceof ApiClientError && action.error.code === 'AUTHORITY_REQUIRED'
  useEffect(() => {
    if (!current || current.state !== 'authorized' || attempts.current.has(current.id)) return
    attempts.current.add(current.id)
    mutate({ id: current.id, action: 'complete' })
  }, [current, mutate])
  const pending = [...new Map((connections.data?.pages.flatMap(page => page.sessions) ?? [])
    .map(item => [item.id, item])).values()]
  const selectedPendingId = pending.some(item => item.id === pendingId) ? pendingId
    : pending.length === 1 ? pending[0]!.id : ''
  const errorCode = begin.error instanceof ApiClientError ? begin.error.code : null
  const error = errorCode === 'WHATSAPP_NOT_CONFIGURED' ? 'notConfigured'
    : errorCode === 'NUMBER_ALREADY_CONNECTING' ? 'numberBusy' : 'failed'
  const numberBusy = (openingError || begin.isError) && error === 'numberBusy'
  const phoneError = invalid.phone ? t('whatsapp.invalid') : numberBusy ? t('whatsapp.numberBusy') : undefined
  const busy = begin.isPending || leaving
  const launch = async (input: WhatsAppConnectInput | { sessionId: string }) => {
    setOpeningError(false)
    try {
      const result = await begin.mutateAsync(input)
      if (!mounted.current || !isCurrentTeamContent(context)) return
      await onSession(result.session.id)
      if (!result.launchUrl || !isCurrentTeamContent(context)) return
      const url = new URL(result.launchUrl)
      const target = await openExternalAuthorizationUrl(url.href)
      if (target === 'browser' && isCurrentTeamContent(context)) {
        const fragment = new URLSearchParams(url.hash.slice(1))
        fragment.set('return', 'history')
        url.hash = fragment.toString()
        setLeaving(true)
        assignExternalAuthorizationUrl(url.href)
      }
    } catch { if (mounted.current) setOpeningError(true) }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const parsed = WhatsAppConnectInputSchema.safeParse({ idempotencyKey: idempotencyKey.current,
      phoneNumber: phoneNumber.trim(), displayName: displayName.trim(), locale: i18n.resolvedLanguage })
    setInvalid({ phone: !parsed.success && parsed.error.issues.some(issue => issue.path[0] === 'phoneNumber'),
      name: !parsed.success && parsed.error.issues.some(issue => issue.path[0] === 'displayName') })
    if (parsed.success) void launch(parsed.data)
  }
  const back = <button className="admin-button admin-button-secondary" onClick={onBack} type="button">
    {t(sessionId ? 'whatsapp.close' : 'whatsapp.back')}
  </button>
  if (sessionId) return <div className="space-y-4" data-testid="whatsapp-connection">
    {current ? <>
      <p className="text-base font-semibold text-[color:var(--tx)]">{current.phoneNumber}</p>
      <Notice role="status" tone={current.state === 'failed' || authorityRequired ? 'warning' : 'info'}>
        {t(`whatsapp.state.${authorityRequired ? 'authority' : current.state}`)}
      </Notice>
      <div className="flex flex-wrap gap-2">
        {current.state === 'signup' ? <button className="admin-button admin-button-primary" disabled={busy}
          onClick={() => void launch({ sessionId })} type="button">{t('whatsapp.continueFacebook')}</button> : null}
        {current.state === 'authorized' ? <button className="admin-button admin-button-primary" disabled={action.isPending}
          onClick={() => mutate({ id: sessionId, action: 'complete' })} type="button">{t('whatsapp.finish')}</button> : null}
        {current.state === 'connected' && current.endpointId ? <button className="admin-button admin-button-primary"
          onClick={() => onConnected(current.endpointId!)} type="button">{t('whatsapp.openChannel')}</button> : null}
        {current.failureCode === 'authority_required' || current.state === 'failed' ? <button
          className="admin-button admin-button-primary" disabled={action.isPending} type="button"
          onClick={() => mutate({ id: sessionId, action: current.state === 'failed' ? 'retry' : 'resume' })}>
          {t(current.failureCode === 'authority_required' ? 'whatsapp.finish' : 'whatsapp.retry')}
        </button> : null}
        {['signup', 'authorized'].includes(current.state) ? <button className="admin-button admin-button-secondary"
          disabled={action.isPending} onClick={() => mutate({ id: sessionId, action: 'cancel' })} type="button">
          {t('whatsapp.cancel')}
        </button> : null}
        {back}
      </div>
      {['registering', 'pending', 'uncertain'].includes(current.state) ?
        <p className="text-sm text-[color:var(--tx2)]">{t('whatsapp.canLeave')}</p> : null}
    </> : connection.isError ? <Notice role="alert" tone="danger">{t('whatsapp.loadFailed')}</Notice>
      : <p role="status">{t('whatsapp.loading')}</p>}
    {action.isError && !authorityRequired || openingError ?
      <Notice role="alert" tone="danger">{t(`whatsapp.${error}`)}</Notice> : null}
    {!current ? back : null}
  </div>
  if (connections.isPending) return <p role="status">{t('whatsapp.loading')}</p>
  if (connections.isError) return <div className="space-y-3">
    <Notice role="alert" tone="danger">{t('whatsapp.loadFailed')}</Notice>
    <button className="admin-button admin-button-secondary" onClick={() => void connections.refetch()} type="button">
      {t('whatsapp.retry')}
    </button>{back}
  </div>
  if (pending.length && !newNumber) return <div className="space-y-4">
    <p className="text-sm text-[color:var(--tx2)]">{t('whatsapp.pendingLead')}</p>
    <FormField label={t('whatsapp.pending')}>
      <Select onChange={event => setPendingId(event.target.value)} value={selectedPendingId}>
        <option value="">{t('whatsapp.chooseNumber')}</option>
        {pending.map(item => <option key={item.id} value={item.id}>{item.phoneNumber}</option>)}
      </Select>
    </FormField>
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={!selectedPendingId}
        onClick={() => void onSession(selectedPendingId)} type="button">{t('whatsapp.continue')}</button>
      <button className="admin-button admin-button-secondary" onClick={() => setNewNumber(true)} type="button">
        {t('whatsapp.anotherNumber')}
      </button>{back}
    </div>
    {connections.hasNextPage ? <button className="admin-button admin-button-secondary" disabled={connections.isFetchingNextPage}
      onClick={() => void connections.fetchNextPage()} type="button">{t('whatsapp.loadMore')}</button> : null}
  </div>
  return <form className="space-y-4" data-testid="whatsapp-connect-form" onSubmit={submit}>
    <p className="text-sm text-[color:var(--tx2)]">{t('whatsapp.lead')}</p>
    <FormField error={phoneError} help={phoneError ? undefined : t('whatsapp.phoneHelp')}
      label={t('whatsapp.phone')} required>
      <Input autoComplete="tel" disabled={busy} inputMode="tel" required onChange={event => {
        idempotencyKey.current = crypto.randomUUID(); setPhoneNumber(event.target.value); setNewNumber(true)
        begin.reset(); setOpeningError(false); setInvalid(value => ({ ...value, phone: false }))
      }}
        placeholder="+447700900001" type="tel" value={phoneNumber} />
    </FormField>
    <FormField error={invalid.name ? t('whatsapp.nameRequired') : undefined} help={t('whatsapp.nameHelp')}
      label={t('whatsapp.name')} required>
      <Input autoComplete="organization" disabled={busy} maxLength={256} required onChange={event => {
        idempotencyKey.current = crypto.randomUUID(); setDisplayName(event.target.value); setNewNumber(true)
      }} value={displayName} />
    </FormField>
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={busy} type="submit">
        {busy ? t('whatsapp.opening') : t('whatsapp.continue')}
      </button>{back}
    </div>
    {(openingError || begin.isError) && !numberBusy
      ? <Notice role="alert" tone="danger">{t(`whatsapp.${error}`)}</Notice> : null}
  </form>
}
