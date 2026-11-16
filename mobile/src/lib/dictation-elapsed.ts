import { useEffect, useState } from 'react'

/** How long a dictation has been recording, as m:ss, or h:mm:ss from an hour. */
export const elapsedLabel = (milliseconds: number) => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60, rest = seconds % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`
}

/** The running recording time while `recording` is true; null otherwise. */
export const useElapsed = (recording: boolean) => {
  const [label, setLabel] = useState<string | null>(null)
  useEffect(() => {
    if (!recording) { setLabel(null); return undefined }
    const since = Date.now()
    setLabel(elapsedLabel(0))
    const timer = setInterval(() => setLabel(elapsedLabel(Date.now() - since)), 1000)
    return () => clearInterval(timer)
  }, [recording])
  return label
}
