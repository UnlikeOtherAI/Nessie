import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { z } from 'zod'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { whatsAppSignup } from '../../../facades/comms/whatsapp'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { ChannelAudiencePicker, type ClientsChannelAudience } from './ChannelAudiencePicker'

const refusal: Record<string, string> = { NUMBER_IN_USE: 'duplicate', SETUP_EXPIRED: 'expired', MEMBER_REQUIRED: 'member',
  TRY_LATER: 'limited', PIN_REQUIRED: 'pinRequired', PIN_MISMATCH: 'pinMismatch', SETUP_PENDING: 'finishing' }

/** `audience` resumes or reconnects an existing channel: its audience is already chosen and only repeated. */
export const WhatsAppConnectForm = ({ team, onBack, onConnected, audience: chosen }: {
  team: string; onBack: () => void; onConnected: (id: string) => void; audience?: ClientsChannelAudience
}) => {
  const { t } = useTranslation('comms')
  const api = useApiClient()
  const cache = useQueryClient()
  const frame = useRef<HTMLIFrameElement>(null)
  const active = useRef(false)
  const pin = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const [attempt, setAttempt] = useState<z.infer<typeof whatsAppSignup.start>>()
  const [number, setNumber] = useState<z.infer<typeof whatsAppSignup.number>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState(false)
  const [restart, setRestart] = useState(0)
  // Chosen before Meta's sign-in, then repeated beside the verified number.
  const [audience, setAudience] = useState<ClientsChannelAudience | undefined>(chosen)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  useEffect(() => {
    if (!audience) return
    let current = true
    api.post('/api/v1/comms/whatsapp/start', {}).then(raw => {
      if (current) setAttempt(whatsAppSignup.start.parse(raw))
    }).catch(() => { if (current) setError('unavailable') })
    return () => { current = false }
  }, [api, audience, restart])

  useEffect(() => {
    if (!attempt || number) return
    let current = true
    let used = false
    const origin = new URL(attempt.launchUrl).origin
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin
        || event.data?.type !== 'nessie.whatsapp') return
      if (event.data.ready) {
        frame.current?.contentWindow?.postMessage({ type: 'nessie.whatsapp.label', label: t('whatsappSetup.meta') }, origin)
        return
      }
      if (used) return
      if (event.data.cancelled || event.data.failed) { used = true; setError('unavailable'); return }
      const result = whatsAppSignup.result.safeParse(event.data.result)
      if (!result.success) return
      used = true
      setBusy(true)
      api.post('/api/v1/comms/whatsapp/preview', { attempt: attempt.attempt, ...result.data }).then(raw => {
        if (current) setNumber(whatsAppSignup.number.parse(raw))
      }).catch(() => { if (current) setError('unavailable') }).finally(() => { if (current) setBusy(false) })
    }
    window.addEventListener('message', receive)
    return () => { current = false; window.removeEventListener('message', receive) }
  }, [api, attempt, number, t])

  const connect = async () => {
    if (!number || !audience || submitting.current) return
    submitting.current = true
    setBusy(true); setError(''); setLocked(true)
    const value = pin.current?.value
    if (pin.current) pin.current.value = ''
    try {
      const outcome = whatsAppSignup.completed.parse(await api.post('/api/v1/comms/whatsapp/complete',
        { proof: number.proof, audience, ...(value ? { pin: value } : {}) }))
      await cache.invalidateQueries({ queryKey: customerCommsKeys.all })
      if (active.current) onConnected(outcome.endpointId)
    } catch (reason) {
      if (!active.current) return
      const code = reason && typeof reason === 'object' && 'code' in reason ? String(reason.code) : ''
      setError(refusal[code] ?? 'unavailable')
      if (code === 'PIN_REQUIRED') setNumber({ ...number, needsRegistration: true })
    } finally {
      submitting.current = false
      if (active.current) setBusy(false)
    }
  }
  const reset = () => {
    setAttempt(undefined); setNumber(undefined); setError(''); setLocked(false); setRestart(n => n + 1)
  }
  const chooseAgain = () => {
    if (chosen) { onBack(); return }
    setAudience(undefined); setAttempt(undefined); setNumber(undefined); setError('')
  }
  const message = error && <p role="alert" className="text-sm text-[color:var(--danger-text)]">
    {t(`whatsappSetup.${error}`)} {error === 'pinMismatch' &&
      <a href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noreferrer">
        {t('whatsappSetup.manager')}</a>}
  </p>
  if (!audience) return <ChannelAudiencePicker team={team} onBack={onBack} onContinue={setAudience} />
  if (!number) return <div className="grid gap-3">{message}
    {error ? <button className="admin-button admin-button-secondary" type="button" onClick={reset}>
      {t('whatsappSetup.retry')}</button>
      : busy || !attempt ? <p role="status">{t('whatsappSetup.checking')}</p>
      : <iframe ref={frame} title={t('whatsappSetup.meta')} src={attempt.launchUrl} className="h-12 w-full border-0"
          referrerPolicy="no-referrer" />}
    <button className="admin-button admin-button-secondary justify-self-start" type="button" onClick={chooseAgain}>
      {t('audience.back')}</button>
  </div>
  const refused = ['limited', 'expired', 'duplicate', 'member'].includes(error)
  return <ChannelAudiencePicker team={team} onBack={chooseAgain} initial={audience} locked
    disabled={busy || refused} submitLabel={locked ? t('whatsappSetup.retry') : undefined}
    onContinue={() => void connect()}>
    <p className="font-semibold" dir="ltr">{t('whatsappSetup.number', { digits: number.address.slice(-4) })}</p>
    {number.needsRegistration && <label className="grid gap-1">{t('whatsappSetup.pin')}
      <input ref={pin} type="password" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off"
        onInput={e => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '') }} className="admin-input" />
      <span className="text-sm text-[color:var(--tx2)]">{t('whatsappSetup.pinHelp')}</span></label>}
    {message}
    {error === 'expired' && <button type="button" className="admin-button admin-button-secondary" onClick={reset}>
      {t('whatsappSetup.meta')}</button>}
  </ChannelAudiencePicker>
}
