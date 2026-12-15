import { useCallback, useEffect, useState } from 'react'
import { reportError } from '../lib/error-reporting-client'

export type SiteAgentHostSdk = typeof import('./site-agent-host-sdk')

/**
 * The page assistant's host SDK, loaded when it is first wanted and kept for
 * the provider's lifetime. `failed` is a download that did not arrive; `retry`
 * asks again.
 */
export const useSiteAgentHostSdk = (wanted: boolean) => {
  const [sdk, setSdk] = useState<SiteAgentHostSdk | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!wanted || sdk || failed) return
    import('./site-agent-host-sdk').then(setSdk, (error: unknown) => {
      reportError(error, 'javascript')
      setFailed(true)
    })
  }, [failed, sdk, wanted])
  const retry = useCallback(() => setFailed(false), [])
  return { sdk, failed, retry }
}
