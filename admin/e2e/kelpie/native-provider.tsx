import { useEffect, useState, type ReactNode } from 'react'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { NativeKelpieBridge } from '../../src/bridges/NativeKelpieBridge'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'

declare global {
  interface Window {
    __kelpieFixture: { grants: number; person: (value: string | null) => void;
      team: (value: string) => void; release: () => void }
  }
}

/** Synthetic API only: production native providers still verify every grant directly with UOA. */
export const KelpieNativeFixtureProvider = ({ children }: { children: ReactNode }) => {
  const [person, setPerson] = useState<string | null>('fixture-person')
  const [team, setTeam] = useState('fixture-team')
  useEffect(() => {
    window.__kelpieFixture = { grants: 0, person: setPerson, team: setTeam, release: () => undefined }
  }, [])
  const auth = { me: person ? { user: { id: person }, context: { organizationId: 'fixture-org', teamId: team } } : null,
    readCurrentAccountSlot: () => 'fixture-slot', logout: async () => setPerson(null),
  } as unknown as AuthSessionContextValue
  const api = { post: async (path: string) => {
    if (path !== '/api/kelpie/session') throw new Error('Unexpected fixture request')
    window.__kelpieFixture.grants += 1
    const state = new URLSearchParams(location.search).get('state')
    if (state === 'grant-error') throw new Error('Fixture grant unavailable')
    if (state === 'grant-delayed') await new Promise<void>(resolve => { window.__kelpieFixture.release = resolve })
    return { issuer: 'https://authentication.unlikeotherai.com', subject: person,
      session: 'a'.repeat(64), accessToken: 'synthetic-browser-fixture', expiresAt: Date.now() + 120_000,
      resource: 'https://api.nessie.works/api/kelpie/connect' }
  } } as unknown as ApiClient
  return <AuthSessionContext.Provider value={auth}><ApiClientProvider client={api}>
    <NativeKelpieBridge /><span hidden data-testid="fixture-person">{person}</span>{children}
  </ApiClientProvider></AuthSessionContext.Provider>
}
