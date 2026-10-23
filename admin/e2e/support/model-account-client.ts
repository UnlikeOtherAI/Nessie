import type { ApiClient, AgentModelOption } from '@nessie/client-core'

/** Empty account setup transport around an existing consumer fixture's API. */
export const withModelAccountAnswers = (base: ApiClient): ApiClient => ({
  ...base,
  get: async <T,>(path: string): Promise<T> => {
    const url = new URL(path, window.location.origin)
    if (url.pathname === '/api/agents/models' && new URLSearchParams(location.search).get('unlinked') === '1') {
      return (await base.get<AgentModelOption[]>(path)).filter(option => option.source !== 'subscription') as T
    }
    if (url.pathname === '/api/accounts') return { accounts: [] } as T
    if (url.pathname === '/api/local-inference/hosts') return { hosts: [], meta: { total: 0 } } as T
    if (url.pathname === '/api/model-subscriptions/providers') return { available: false, providers: [] } as T
    if (url.pathname === '/api/executors' || url.pathname === '/api/model-subscriptions') return [] as T
    return base.get<T>(path)
  },
})
