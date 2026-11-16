import { createContext, useContext } from 'react'

export type ShellReadPolicy = { directoryEnabled: boolean; attentionEnabled: boolean; attentionPolling: boolean }
export const ShellReadPolicyContext = createContext<ShellReadPolicy>({
  directoryEnabled: true, attentionEnabled: true, attentionPolling: true,
})
export const useShellReadPolicy = (): ShellReadPolicy => useContext(ShellReadPolicyContext)
