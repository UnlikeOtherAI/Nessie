import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { SecretRevealVerificationMethodSchema, type SecretRevealVerificationMethod } from '@nessie/schemas'

import { useRevealSecret } from '../../../facades/secrets/reveal'
import { claimError } from '../../../lib/claimed-errors'

export type RevealIntent = 'show' | 'copy'
export type RevealProblem = 'denied' | 'rateLimited' | 'failed' | 'copyFailed'

const DENIED = new Set(['SECRET_REVEAL_DENIED', 'SECRET_REVEAL_PERSON_ONLY', 'SUPERVISED_MEMBER', 'SECRET_NOT_FOUND',
  'SECRET_NOT_ACTIVE'])
const COPIED_HINT_MS = 1_800

/** The method the server named when it asked for a fresh sign-in, or `unavailable`. */
const askedMethod = (error: ApiClientError): SecretRevealVerificationMethod => {
  const method = (error.details as { method?: unknown } | undefined)?.method
  const parsed = SecretRevealVerificationMethodSchema.safeParse(method)
  return parsed.success ? parsed.data : 'unavailable'
}

/**
 * One secret's Show and Copy (docs/secret-management-spec.md → "Showing a
 * secret"). The value lives only in this hook's state while it is shown; it
 * goes when the person hides it, when the time the server set runs out, when
 * the window loses focus or the page is hidden, and when the row unmounts.
 * Copy fetches it, puts it on the clipboard and never draws it. When the
 * server asks for a fresh sign-in, `verification` names the method and the
 * intent, and `resume` carries that intent out once the person has signed in,
 * so they come back to the same row with what they asked for.
 */
export const useSecretValueReveal = (reference: string) => {
  const reveal = useRevealSecret()
  const [value, setValue] = useState<string | null>(null)
  const [hideAfterMs, setHideAfterMs] = useState(0)
  const [busy, setBusy] = useState<RevealIntent | null>(null)
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<RevealProblem | null>(null)
  const [verification, setVerification] =
    useState<{ intent: RevealIntent; method: SecretRevealVerificationMethod } | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const hide = useCallback(() => {
    setValue(null)
    setHideAfterMs(0)
  }, [])

  useEffect(() => {
    if (value === null) return undefined
    const timer = window.setTimeout(hide, hideAfterMs)
    const onVisibility = () => { if (document.visibilityState === 'hidden') hide() }
    window.addEventListener('blur', hide)
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', hide)
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [hide, hideAfterMs, value])

  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), COPIED_HINT_MS)
    return () => window.clearTimeout(timer)
  }, [copied])

  /** The value from the server, or null with the reason set. The mutation never keeps it. */
  const fetchValue = async (intent: RevealIntent): Promise<{ value: string; hideAfterSeconds: number } | null> => {
    try {
      const { value: shown, hideAfterSeconds } = await reveal.mutateAsync(reference)
      return { hideAfterSeconds, value: shown }
    } catch (error) {
      claimError(error)
      if (!mounted.current) return null
      if (error instanceof ApiClientError && error.code === 'SECRET_REVEAL_VERIFICATION_REQUIRED') {
        setVerification({ intent, method: askedMethod(error) })
      } else if (error instanceof ApiClientError && error.code === 'SECRET_REVEAL_RATE_LIMITED') {
        setProblem('rateLimited')
      } else if (error instanceof ApiClientError && error.code && DENIED.has(error.code)) {
        setProblem('denied')
      } else {
        setProblem('failed')
      }
      return null
    } finally {
      reveal.reset()
    }
  }

  const act = async (intent: RevealIntent) => {
    setProblem(null)
    setCopied(false)
    setBusy(intent)
    try {
      const result = await fetchValue(intent)
      if (!result || !mounted.current) return
      if (intent === 'show') {
        setHideAfterMs(result.hideAfterSeconds * 1_000)
        setValue(result.value)
        return
      }
      try {
        if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
        await navigator.clipboard.writeText(result.value)
        if (mounted.current) setCopied(true)
      } catch {
        if (mounted.current) setProblem('copyFailed')
      }
    } finally {
      if (mounted.current) setBusy(null)
    }
  }

  return {
    busy,
    copied,
    copy: () => act('copy'),
    hide,
    hideAfterMs,
    problem,
    show: () => act('show'),
    value,
    verification,
    /** Signed in again: do what the person asked for. */
    resume: () => {
      const intent = verification?.intent
      setVerification(null)
      if (intent) void act(intent)
    },
    dismissVerification: () => setVerification(null),
  }
}
