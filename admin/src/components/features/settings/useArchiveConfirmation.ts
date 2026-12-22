import { useRef, useState } from 'react'

export function useArchiveConfirmation(onArchive: (requestId: string) => Promise<void>) {
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const submitting = useRef(false)
  const requestId = useRef<string | null>(null)
  const confirm = async () => {
    if (submitting.current) return
    submitting.current = true
    setPending(true)
    setFailed(false)
    try {
      requestId.current ??= crypto.randomUUID()
      await onArchive(requestId.current)
    } catch {
      setFailed(true)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  const close = () => { if (!submitting.current) { setFailed(false); setStep(0) } }
  const begin = () => { setFailed(false); setStep(1) }
  const advance = () => {
    if (step === 1) setStep(2)
    if (step === 2) void confirm()
  }
  return { step, pending, failed, close, begin, advance }
}
