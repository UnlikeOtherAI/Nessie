import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { ExecutorSsoVerification, SecretRevealVerificationMethod } from '@nessie/schemas'

import { useStartSecretRevealChallenge, useVerifySecretReveal } from '../../../facades/secrets/reveal'
import { claimError } from '../../../lib/claimed-errors'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { SignInCodeFields } from '../../shared/SignInCodeFields'
import { AdminRevealButton, type SecretRevealButton, type SecretRevealCopy } from './secret-reveal-copy'

/**
 * "Sign in again" before a secret is shown: the person's password on an
 * install that signs in with one, or the code the sign-in service sends on
 * one bound to it. Nothing typed here outlives the dialog, and every field is
 * private DOM, out of reach of page automation and the page assistant.
 */
export const SecretRevealVerificationDialog = ({
  button: Button = AdminRevealButton, copy, method, onClose, onVerified,
}: {
  button?: SecretRevealButton
  copy: SecretRevealCopy['verify']
  method: SecretRevealVerificationMethod
  onClose: () => void
  onVerified: () => void
}) => {
  const verify = useVerifySecretReveal()
  const start = useStartSecretRevealChallenge()
  const [password, setPassword] = useState('')
  const [code, setCode] = useState<ExecutorSsoVerification | null>(null)
  const [twoFactorRequired, setTwoFactorRequired] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const pending = verify.isPending || start.isPending

  const sendCode = async () => {
    setError(null)
    try {
      const challenge = await start.mutateAsync()
      setCode({ challengeId: challenge.challengeId, code: '' })
      setTwoFactorRequired(challenge.twoFactorRequired)
    } catch (failure) {
      claimError(failure)
      setError(failure instanceof ApiClientError && failure.code === 'SECRET_REVEAL_VERIFICATION_UNAVAILABLE'
        ? copy.unavailable : copy.failed)
    } finally {
      start.reset()
    }
  }

  useEffect(() => {
    if (method === 'sso_code') void sendCode()
    // Send one code when the dialog opens for a code; Resend sends the next.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately once per opening.
  }, [method])

  const close = () => {
    setPassword('')
    setCode(null)
    verify.reset()
    onClose()
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (pending) return
    setError(null)
    const body = method === 'password' ? { currentPassword: password } : code ? { verification: code } : null
    if (!body || (method === 'password' && !password)) return
    try {
      await verify.mutateAsync(body)
      setPassword('')
      setCode(null)
      onVerified()
    } catch (failure) {
      claimError(failure)
      setPassword('')
      const wrong = failure instanceof ApiClientError && failure.code === 'SECRET_REVEAL_VERIFICATION_FAILED'
      setError(wrong ? (method === 'password' ? copy.wrongPassword : copy.wrongCode) : copy.failed)
    } finally {
      verify.reset()
    }
  }

  const canConfirm = method === 'password' ? password.length > 0
    : Boolean(code && /^\d{6}$/.test(code.code) && (!twoFactorRequired || /^\d{6}$/.test(code.twoFactorCode ?? '')))

  return (
    <Dialog
      dismissDisabled={pending}
      footer={method === 'unavailable' ? (
        <div className="flex flex-wrap justify-end gap-2"><Button onClick={close} tone="quiet">{copy.cancel}</Button></div>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={pending} onClick={close} tone="quiet">{copy.cancel}</Button>
          <Button disabled={pending || !canConfirm} form="secret-reveal-verification" tone="primary" type="submit">
            {copy.confirm}
          </Button>
        </div>
      )}
      initialFocusRef={method === 'password' ? passwordRef : undefined}
      onClose={close}
      open
      title={copy.title}
    >
      <form className="grid gap-3" data-nessie-private="human-verification" id="secret-reveal-verification"
        noValidate onSubmit={(event) => void submit(event)}>
        {method === 'unavailable' ? <p className="text-sm">{copy.unavailable}</p> : <p className="text-sm">{copy.intro}</p>}
        {method === 'password' ? (
          <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
            {copy.password}
            <input autoComplete="current-password" className="admin-input" disabled={pending}
              onChange={(event) => setPassword(event.target.value)} ref={passwordRef} type="password" value={password} />
          </label>
        ) : null}
        {method === 'sso_code' ? (
          <SignInCodeFields copy={copy.code} onChange={setCode} onConfirm={() => void submit()}
            onResend={() => void sendCode()}
            pending={pending} twoFactorRequired={twoFactorRequired} verification={code} />
        ) : null}
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
