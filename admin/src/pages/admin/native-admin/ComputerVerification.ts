import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSsoVerification } from '@nessie/schemas'
import type { AdminItem } from '../../../lib/native-admin-presentation'

export function useApprovalFields() {
  const { t } = useTranslation('executors')
  const [invalid, setInvalid] = useState(false)
  return (items: AdminItem[], verification: ExecutorSsoVerification | null, second: boolean, expired: boolean,
    pending: boolean, label: string, send: () => void, approve: (entry: ExecutorSsoVerification) => void) => {
    const start = () => { setInvalid(false); send() }
    items.push({ id: 'verification', kind: 'notice', label: t(verification ? 'review.sentCode' : 'review.verifyDescription') })
    if (!verification) {
      items.push({ id: 'send', kind: 'button', primary: true, label: t('review.sendCode'), disabled: pending, run: start })
      return
    }
    if (expired || invalid) items.push({ id: 'verification-error', kind: 'notice', tone: 'danger',
      label: t(expired ? 'retainedImport.codeExpired' : 'retainedImport.verificationFailed') })
    if (!expired && !pending) {
      items.push({ id: 'email', kind: 'secret', label: t('review.emailCode'), form: 'approve', limit: 6, required: true })
      if (second) items.push({ id: 'factor', kind: 'secret', label: t('review.authenticatorCode'), form: 'approve',
        limit: 6, required: true })
      items.push({ id: 'approve', kind: 'submit', form: 'approve', label, primary: true, run: fields => {
        if (!/^\d{6}$/.test(fields.email!) || (second && !/^\d{6}$/.test(fields.factor!))) {
          setInvalid(true)
          return
        }
        setInvalid(false)
        approve({ ...verification, code: fields.email!, ...(second ? { twoFactorCode: fields.factor! } : {}) })
      } })
    }
    items.push({ id: 'resend', kind: 'button', label: t('review.resend'), disabled: pending, run: start })
  }
}
