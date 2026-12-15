import { useCallback, useEffect, useState } from 'react'

import { fetchManifest, type Loaded } from './manifest'
import { detectIntelMac, detectPlatform, type ArchitectureHints, type Platform } from './platform'

/** The downloads manifest, read once the page is in a browser; `retry` reads it again after a failure. */
export const useDownloads = (): { loaded: Loaded; retry: () => void } => {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoaded({ status: 'loading' })
    void fetchManifest(controller.signal).then((result) => {
      if (!controller.signal.aborted) setLoaded(result)
    })
    return () => controller.abort()
  }, [attempt])
  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return { loaded, retry }
}

export type Visitor = {
  /** Null until the page is running in a browser. */
  platform: Platform | null
  /** True only when the browser says this Mac has an Intel processor. */
  intelMac: boolean
}

export const useVisitor = (): Visitor => {
  const [visitor, setVisitor] = useState<Visitor>({ intelMac: false, platform: null })
  useEffect(() => {
    const platform = detectPlatform(navigator)
    setVisitor({ intelMac: false, platform })
    if (platform !== 'mac') return undefined
    let current = true
    void detectIntelMac(navigator as ArchitectureHints).then((intelMac) => {
      if (current && intelMac) setVisitor({ intelMac, platform })
    })
    return () => { current = false }
  }, [])
  return visitor
}
