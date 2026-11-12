import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { Switch } from '../../components/primitives/Switch'
import { CodeSendAfterSaveError, useTelephoneProfile } from '../../facades/voice/telephone-profile'
import { TelephoneProfileCalls } from './TelephoneProfileCalls'

/** UOA is the only profile store; verification digits stay in this form and are never placed in Clients. */
export const TelephoneProfileSection = () => {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const [number, setNumber] = useState('')
  const [code, setCode] = useState('')
  const [numberError, setNumberError] = useState<string>()
  const [codeError, setCodeError] = useState<string>()
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const { query, save, send, verify, visibility, remove } = useTelephoneProfile(me?.auth.providerType === 'uoa')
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
  if (me?.auth.providerType !== 'uoa') return null
  if (query.isPending) return <SettingsGroup title={t('telephone.title')}>
    <SettingsRow title={t('telephone.number')}>{t('common.loading')}</SettingsRow>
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
        if (!number.trim()) { setNumberError(t('telephone.numberRequired')); return }
        if (!/^\+[1-9][0-9]{6,14}$/.test(number)) { setNumberError(t('telephone.numberInvalid')); return }
        setNumberError(undefined)
        save.mutate(number, { onSuccess: challenge => {
          setNumber(''); setCode(''); setChallengeId(challenge?.challengeId ?? null)
        } })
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
        type="button" disabled={busy} onClick={() => remove.mutate(undefined, { onSuccess: () => { setChallengeId(null); setCode('') } })}>{t('common.remove')}</button> : null}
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
            if (target) send.mutate(target, { onSuccess: challenge => {
              setCode(''); setCodeError(undefined); setChallengeId(challenge.challengeId)
            } })
          }}>
          {t('telephone.verifyButton')}</button> : <span className="text-sm text-[color:var(--tx2)]">
            {t('telephone.noSender')}</span>}
      </div>
    </SettingsRow> : null}
    {challengeId ? <SettingsRow title={t('telephone.code')}
      layout="stacked"><form className="flex flex-wrap items-end gap-2" noValidate onSubmit={(event) => {
        event.preventDefault()
        if (!/^[0-9]{6}$/.test(code)) { setCodeError(t('telephone.codeInvalid')); return }
        setCodeError(undefined)
        if (challengeId) verify.mutate({ challengeId, code }, { onSuccess: () => {
          setChallengeId(null); setCode(''); setCodeError(undefined)
        } })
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
  </SettingsGroup><TelephoneProfileCalls /></>
}
