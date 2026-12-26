import { useCallback, useState } from 'react'
import type { ExecutorSsoVerification } from '@nessie/schemas'

import { type ExecutorVerificationTarget, useStartExecutorVerification } from '../../../facades/executors/hooks'

const SIX_DIGITS = /^\d{6}$/

/**
 * The emailed sign-in code one prepared change is confirmed with, for a person whose account has no
 * password. The server sends and checks the code; this only holds what was typed.
 */
export const useExecutorSsoChallenge = (
  target: ExecutorVerificationTarget,
  confirmationToken: string | null,
  required: boolean,
) => {
  const startVerification = useStartExecutorVerification()
  const [verification, setVerification] = useState<ExecutorSsoVerification | null>(null)
  const [twoFactorRequired, setTwoFactorRequired] = useState(false)

  const start = async () => {
    if (!confirmationToken) return
    const challenge = await startVerification.mutateAsync({ confirmationToken, target })
    setVerification({ challengeId: challenge.challengeId, code: '' })
    setTwoFactorRequired(challenge.twoFactorRequired)
  }
  const reset = useCallback(() => {
    setVerification(null)
    setTwoFactorRequired(false)
  }, [])
  /** A code was sent and what was typed cannot be one yet. */
  const incomplete = (entry: ExecutorSsoVerification | null) => Boolean(required && entry
    && (!SIX_DIGITS.test(entry.code) || (twoFactorRequired && !SIX_DIGITS.test(entry.twoFactorCode ?? ''))))

  return {
    incomplete, reset, sending: startVerification.isPending, setVerification, start, twoFactorRequired, verification,
  }
}
