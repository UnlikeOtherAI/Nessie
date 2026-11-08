import { useEffect, useState, type ReactNode } from 'react'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/providers/notifications.css'
import { NativeKelpieBridge } from '../../src/bridges/NativeKelpieBridge'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'

declare global {
  interface Window {
    __kelpieFixture: { grants: number; person: (value: string | null) => void;
      team: (value: string) => void; release: () => void; logoutFails: boolean }
  }
}

/** Synthetic API only: production native providers still verify every grant directly with UOA. */
export const KelpieNativeFixtureProvider = ({ children }: { children: ReactNode }) => {
  const [scenario] = useState(() => new URLSearchParams(location.search).get('state'))
  const [person, setPerson] = useState<string | null>('fixture-person')
  const [team, setTeam] = useState('fixture-team')
  const localBrowser = new URLSearchParams(location.search).has('local-browser')
  useEffect(() => {
    window.__kelpieFixture = { grants: 0, person: setPerson, team: setTeam,
      release: () => undefined, logoutFails: scenario === 'logout-error' }
  }, [scenario])
  const auth = { me: person ? { user: { id: person }, auth: { uoaSubject: localBrowser ? person + '-uoa' : undefined }, context: { organizationId: 'fixture-org', teamId: team } } : null,
    readCurrentAccountSlot: () => 'fixture-slot', logout: async () => {
      if (window.__kelpieFixture.logoutFails) throw new Error('Fixture logout unavailable')
      setPerson(null)
      return 'signed-out'
    },
  } as unknown as AuthSessionContextValue
  const api = { post: async (path: string) => {
    if (path !== '/api/kelpie/session') throw new Error('Unexpected fixture request')
    window.__kelpieFixture.grants += 1
    const state = scenario
    if (state === 'grant-error') throw new Error('Fixture grant unavailable')
    if (state === 'grant-delayed') await new Promise<void>(resolve => { window.__kelpieFixture.release = resolve })
    return { issuer: 'https://authentication.unlikeotherai.com', subject: person + '-uoa',
      session: 'a'.repeat(64), accessToken: 'synthetic-browser-fixture', expiresAt: Date.now() + 120_000,
      resource: 'https://api.nessie.works/api/kelpie/connect' }
  } } as unknown as ApiClient
  return <AuthSessionContext.Provider value={auth}><ApiClientProvider client={api}>
    <ToastProvider>
      <NativeKelpieBridge /><span hidden data-testid="fixture-person">{person}</span>{children}
    </ToastProvider>
  </ApiClientProvider></AuthSessionContext.Provider>
}
