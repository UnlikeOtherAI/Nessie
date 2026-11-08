import { useLayoutEffect, useMemo, type RefObject } from 'react'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { createT3FiniteReadSiteAgentCapabilities } from '../../../lib/t3-finite-read-site-agent'
import { createT3FiniteReadTransport } from './finite-read'
import { hasLiveT3ThreadState, type T3ThreadPort } from './thread-port'

/** Registration consumes an original-host port, never metadata or bootstrap success. */
export const useT3ThreadPageTools = (root: RefObject<HTMLElement | null>, port: T3ThreadPort | undefined) => {
  const api = useApiClient()
  const content = useTeamContentContext()
  const lifetime = useMemo(() => ({ active: false, api, content, signal: port?.signal, scopeKey: port?.scopeKey }),
    [api, content, port?.signal, port?.scopeKey])
  const page = useMemo(() => {
    const assertCurrent = () => {
      if (!port || !lifetime.active || !root.current?.isConnected) throw new Error('T3_DETAIL_RETIRED')
      const state = port.assertCurrent()
      if (!hasLiveT3ThreadState(state)) throw new Error('T3_DETAIL_STATE_UNAVAILABLE')
    }
    const transport = port ? createT3FiniteReadTransport(api, port.identity.executorId, content) : undefined
    const definitions = port && transport && hasLiveT3ThreadState(port.state)
      ? createT3FiniteReadSiteAgentCapabilities({ read: async (body, options) => {
        assertCurrent()
        const result = await transport.read(body, options)
        assertCurrent()
        return result
      } }, { executorId: port.identity.executorId, environmentId: port.identity.environmentId, signal: port.signal })
      : []
    return definitions
  }, [api, content, lifetime, port, root])
  useLayoutEffect(() => {
    lifetime.active = true
    return () => { lifetime.active = false }
  }, [lifetime])
  useSiteAgentCapabilities(root, page, port?.scopeKey)
}
