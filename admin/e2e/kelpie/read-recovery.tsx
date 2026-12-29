import { useEffect, useState } from 'react'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { KelpiePanel } from '../../src/components/features/kelpie/KelpiePanel'

/** Background cases count manual requests. The foreground case also exercises polling. */
export const BrowserReadFixture = ({ devices, jobs, state }: {
  devices: KelpieAccountDevice[]; jobs: KelpieJobSummary[]; state: 'error' | 'devices-error' | 'jobs-error'
}) => {
  const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  useEffect(() => {
    focusManager.setFocused(new URLSearchParams(location.search).has('foreground'))
    return () => focusManager.setFocused(undefined)
  }, [])
  const [api] = useState(() => {
    const reads = { devices: 0, jobs: 0 }
    return { get: async (path: string) => {
      const name = path === '/api/v1/integrations/kelpie/devices' ? 'devices'
        : path === '/api/v1/integrations/kelpie/jobs' ? 'jobs' : null
      if (!name) throw new Error('Unexpected browser fixture read')
      reads[name]++
      document.documentElement.dataset[name] = String(reads[name])
      if ((state === 'error' || state === name + '-error') && reads[name] === 1) {
        throw new ApiClientError('Browser read refused', 'FORBIDDEN', 403)
      }
      if (state === 'error') return []
      return name === 'devices' ? devices : jobs
    } } as unknown as ApiClient
  })
  return <QueryClientProvider client={queries}><ApiClientProvider client={api}>
    <KelpiePanel />
  </ApiClientProvider></QueryClientProvider>
}
