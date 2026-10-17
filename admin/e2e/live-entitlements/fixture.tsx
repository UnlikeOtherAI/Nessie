import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useProjects } from '../../src/facades/projects/hooks'
import { useSessionMe } from '../../src/facades/auth/hooks'
import { initializeLocalization } from '../../src/i18n/i18n'
import { READ_CACHE_KEY } from '../../src/lib/read-query-cache'
import { scopedContentStorageKey } from '../../src/lib/team-content-context'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { TeamQueryProvider } from '../../src/providers/TeamQueryProvider'
import { readCacheScope } from '../../src/providers/read-cache-policy'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import { projectKeys } from '../../src/facades/projects/keys'
import { project } from './data'
import '../../src/styles.css'

const EntitledContent = () => {
  const { me } = useAuthSession()
  const projects = useProjects()
  const [effectPasses, setEffectPasses] = useState(0)
  useEffect(() => { setEffectPasses((count) => count + 1) }, [])
  return <><p aria-label="Current role">{me?.user.roleIds.join(',')}</p>
    {projects.data?.map((item) => <p key={item.id}>{item.name}</p>)}
    <p aria-label="Project query">{projects.isFetching ? 'refreshing' : 'settled'}</p>
    <p aria-label="StrictMode effect passes">{effectPasses}</p>
  </>
}
const Entitlements = () => {
  const { me, sessionState } = useAuthSession()
  const poll = useSessionMe()
  const context = useTeamContentContext()
  const seeded = useRef(false)
  const [prepared, setPrepared] = useState(false)
  const [refreshes, setRefreshes] = useState(0)
  useEffect(() => {
    if (!me || !context.key || seeded.current) return
    seeded.current = true
    const key = scopedContentStorageKey(READ_CACHE_KEY, context)!
    localStorage.setItem(key, JSON.stringify({ version: 2, scope: readCacheScope(location.origin, me),
      entries: [{ key: projectKeys.all, data: [project], updatedAt: Date.now() }] }))
    setPrepared(true)
  }, [context, me])
  return <>
    <h1>Live project permissions</h1>
    <output aria-label="Session state">{sessionState}</output>
    <output aria-label="Content generation">{context.generation}</output>
    <output aria-label="Completed refreshes">{refreshes}</output>
    <button disabled={!me || poll.isFetching} onClick={() => {
      void poll.refetch().then(() => setRefreshes((count) => count + 1))
    }}>Refresh permissions</button>
    {prepared && context.key ? (
      <TeamQueryProvider key={context.generation}><EntitledContent /></TeamQueryProvider>
    ) : null}
  </>
}
const queries = new QueryClient({ defaultOptions: {
  queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
} })
document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={queries}>
  <AuthSessionProvider><ApiClientProvider><main className="min-h-screen p-6">
    <Entitlements />
  </main></ApiClientProvider></AuthSessionProvider>
</QueryClientProvider></StrictMode>)
