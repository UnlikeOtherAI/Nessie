import { Skeleton } from '../../components/primitives/Skeleton'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { Switch } from '../../components/primitives/Switch'
import { parseHashParam, useConsumedHashIntent } from '../../navigation/intent'
import { useTelephoneCalls } from '../../facades/voice/telephone-calls'
import { TelephoneProfileCalls } from './TelephoneProfileCalls'

const Profile = z.object({ phone: z.object({ number: z.string().nullable(), pendingNumber: z.string().nullable(),
  verifiedAt: z.string().nullable(), visibility: z.enum(['private', 'team']) }).nullable() }).strict()
const Read = Profile.extend({ canVerify: z.boolean() }).strict()
const Challenge = z.object({ challengeId: z.string().uuid(), expiresAt: z.string() }).strict()
const path = '/api/v1/comms/voice/telephone/profile'
const parseTelephoneChallenge = parseHashParam('telephoneChallenge')
class CodeSendAfterSaveError extends Error {}

/** UOA is the only profile store; verification digits stay in this form and are never placed in Clients. */
export const useTelephoneProfile = () => {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const api = useApiClient()
  const cache = useQueryClient()
  const [number, setNumber] = useState('')
  const [code, setCode] = useState('')
  const [numberError, setNumberError] = useState<string>()
  const [codeError, setCodeError] = useState<string>()
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const linkedChallenge = useConsumedHashIntent('telephoneChallenge', parseTelephoneChallenge)
  useEffect(() => {
    const linked = Challenge.shape.challengeId.safeParse(linkedChallenge.value)
    if (!linked.success) return
    setChallengeId(linked.data)
    setCode('')
    setCodeError(undefined)
  }, [linkedChallenge])
  const key = ['telephone-profile', me?.user.id, me?.context.organizationId, me?.context.teamId]
  const query = useQuery({ enabled: me?.auth.providerType === 'uoa', queryKey: key,
    queryFn: async () => Read.parse(await api.get(path)), retry: false })
  // Team call access is checked independently. Start both reads together, retaining
  // the profile's existing loading and refusal states before showing any calls.
  const calls = useTelephoneCalls(me?.auth.providerType === 'uoa' && !query.isError)
  const refresh = () => cache.invalidateQueries({ queryKey: key })
  const save = useMutation({ mutationFn: async (value: string) => {
    Profile.parse(await api.post(path, { number: value }))
    const current = Read.parse(await api.get(path))
    if (!current.canVerify) return null
    try { return Challenge.parse(await api.post(path + '/start', { number: value })) }
    catch { throw new CodeSendAfterSaveError() }
  }, onSuccess: (challenge) => {
    setNumber('')
    setCode('')
    setChallengeId(challenge?.challengeId ?? null)
  }, onSettled: refresh })
  const send = useMutation({ mutationFn: (value: string) =>
    api.post(path + '/start', { number: value }).then((result) => Challenge.parse(result)),
  onSuccess: (challenge) => { setCode(''); setCodeError(undefined); setChallengeId(challenge.challengeId) }, onSettled: refresh })
  // A verification entry is single-use. Keep it out of both the mutation cache and screen data.
  const entry = useRef('')
  const verify = useMutation({ retry: false, mutationFn: async () => {
    const digits = entry.current
    entry.current = ''
    return Profile.parse(await api.post(path + '/verify', { challengeId, code: digits }))
  },
  onSuccess: () => { setChallengeId(null); setCode(''); setCodeError(undefined) }, onSettled: refresh })
  const visibility = useMutation({ mutationFn: (shown: boolean) => api.post(path + '/visibility', {
    visibility: shown ? 'team' : 'private',
  }).then((result) => Profile.parse(result)), onSettled: refresh })
  const remove = useMutation({ mutationFn: () => api.delete(path).then((result) => Profile.parse(result)),
    onSuccess: () => { setChallengeId(null); setCode('') }, onSettled: refresh })
  const phone = query.data?.phone
  const needsVerification = Boolean(phone && (!phone.verifiedAt || (phone.pendingNumber
    && phone.pendingNumber !== phone.number)))
  const busy = save.isPending || send.isPending || verify.isPending || visibility.isPending || remove.isPending
  const latest = [save, send, verify, visibility, remove].reduce((left, right) =>
    right.submittedAt > left.submittedAt ? right : left)
  let errorKey = 'telephone.removeFailed'
  if (latest === save) errorKey = save.error instanceof CodeSendAfterSaveError
    ? 'telephone.sendFailed' : 'telephone.saveFailed'
  else if (latest === send) errorKey = 'telephone.sendFailed'
  else if (latest === verify) errorKey = 'telephone.codeRejected'
  else if (latest === visibility) errorKey = 'telephone.visibilityFailed'
  const saveNumber = (input: string) => {
    if (busy) return
    const value = input.trim()
    if (!value) { setNumberError(t('telephone.numberRequired')); return }
    if (!/^\+[1-9][0-9]{6,14}$/.test(value)) { setNumberError(t('telephone.numberInvalid')); return }
    setNumberError(undefined)
    save.mutate(value)
  }
  const verifyCode = (value: string) => {
    if (busy || !challengeId) return
    if (!/^[0-9]{6}$/.test(value)) { setCodeError(t('telephone.codeInvalid')); return }
    setCodeError(undefined)
    entry.current = value
    verify.mutate()
  }
  return { t, me, query, phone, calls, busy, latest, errorKey, visibility, remove, send, save, saveNumber,
    needsVerification, challengeId, verifyCode, number, setNumber, numberError, setNumberError,
    code, setCode, codeError, setCodeError }
}

export const TelephoneProfileSection = () => {
  const { t, me, query, phone, calls, busy, latest, errorKey, visibility, remove, send, saveNumber,
    needsVerification, challengeId, verifyCode, number, setNumber, numberError, setNumberError,
    code, setCode, codeError, setCodeError } = useTelephoneProfile()
  if (me?.auth.providerType !== 'uoa') return null
  if (query.isPending) return <SettingsGroup title={t('telephone.title')}>
    <SettingsRow title={t('telephone.number')}><Skeleton label={t('common.loading')} variant="list" count={1} /></SettingsRow>
  </SettingsGroup>
  if (query.isError) return <SettingsGroup title={t('telephone.title')}>
    <SettingsRow title={t('telephone.number')}><Notice tone="danger" role="alert">
      {t('telephone.loadFailed')}{' '}
      <button className="underline" onClick={() => void query.refetch()} type="button">{t('common.retry')}</button>
    </Notice></SettingsRow>
  </SettingsGroup>
  return <><SettingsGroup title={t('telephone.title')}>
    {phone?.number ? <SettingsRow title={t('telephone.number')}>
      <span className="flex flex-wrap items-center gap-2"><span>{phone.number}</span>
        {phone.verifiedAt ? <Pill tone="success" uppercase={false}>{t('telephone.verified')}</Pill> : null}</span>
    </SettingsRow> : null}
    {phone?.pendingNumber && phone.pendingNumber !== phone.number ? <SettingsRow
      title={t('telephone.pending')} description={phone.number ? t('telephone.pendingHint') : undefined}>
      <span>{phone.pendingNumber}</span>
    </SettingsRow> : null}
    <SettingsRow title={phone?.number || phone?.pendingNumber
      ? t('telephone.change') : t('telephone.add')} layout="stacked">
      <form className="flex flex-wrap items-end gap-2" noValidate onSubmit={(event) => {
        event.preventDefault()
        saveNumber(number)
      }}>
        <FormField error={numberError} label={t('telephone.number')} required>
          <Input
            autoComplete="tel"
            inputMode="tel"
            onChange={(event) => { setNumber(event.target.value.trim()); setNumberError(undefined) }}
            placeholder="+44…"
            type="tel"
            value={number}
          />
        </FormField>
        <button className="admin-button admin-button-secondary" type="submit"
          disabled={busy}>{t('telephone.save')}</button>
      </form>
      {phone?.number || phone?.pendingNumber ? <button className="admin-button admin-button-secondary mt-2"
        type="button" disabled={busy} onClick={() => remove.mutate()}>{t('common.remove')}</button> : null}
    </SettingsRow>
    {phone?.number ? <SettingsRow title={t('telephone.colleagueVisibility')}>
      <Switch checked={phone.visibility === 'team'} disabled={busy}
        label={t('telephone.colleagueVisibility')} onChange={(shown) => visibility.mutate(shown)} />
    </SettingsRow> : null}
    {needsVerification ? <SettingsRow title={t('telephone.verification')}>
      <div className="flex flex-wrap gap-2">
        {query.data?.canVerify ? <button className="admin-button admin-button-secondary" type="button"
          disabled={busy} onClick={() => {
            const target = phone?.pendingNumber ?? phone?.number
            if (target) send.mutate(target)
          }}>
          {t('telephone.verifyButton')}</button> : <span className="text-sm text-[color:var(--tx2)]">
            {t('telephone.noSender')}</span>}
      </div>
    </SettingsRow> : null}
    {challengeId ? <SettingsRow title={t('telephone.code')}
      layout="stacked"><form className="flex flex-wrap items-end gap-2" noValidate onSubmit={(event) => {
        event.preventDefault()
        verifyCode(code)
      }}><FormField error={codeError} label={t('telephone.code')} required><Input
        autoComplete="one-time-code"
        inputMode="numeric"
        maxLength={6}
        onChange={(event) => {
          setCode(event.target.value.replace(/[^0-9]/g, ''))
          setCodeError(undefined)
        }}
        value={code}
      /></FormField>
      <button className="admin-button admin-button-primary" disabled={busy}
        type="submit">{t('telephone.confirm')}</button></form></SettingsRow> : null}
    {latest.isError ? <SettingsRow title={t('telephone.verification')}>
      <Notice role="alert" tone="danger">{t(errorKey)}</Notice>
    </SettingsRow> : null}
  </SettingsGroup><TelephoneProfileCalls calls={calls} /></>
}
