import type { QueryKey } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import { useCompositeRefusalSubscription } from '../composite-cache'
import { createContext, useContext } from 'react'

export type ShellReadPolicy = { directoryEnabled: boolean; attentionEnabled: boolean; attentionPolling: boolean }
export const ShellReadPolicyContext = createContext<ShellReadPolicy>({
  directoryEnabled: true, attentionEnabled: true, attentionPolling: true,
})
export const useShellReadPolicy = (): ShellReadPolicy => useContext(ShellReadPolicyContext)

export const useShellQuerySubscription = (key: QueryKey) => {
  const client = useQueryClient()
  const subscribed = useCompositeRefusalSubscription(client, key, true)
  return { subscribed, retryOnMount: false } as const
}
