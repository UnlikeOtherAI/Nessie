import { useEffect, useState, type ReactNode } from 'react'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/providers/notifications.css'
import { useNativeKelpieAvailable } from '../../src/hooks/useNativeKelpieAvailable'
import { useNativeKelpiePresentation } from '../../src/components/features/kelpie/useNativeKelpiePresentation'
import { nativeKelpieClientId } from '../../src/lib/native-kelpie'
import { NativeKelpieBridge } from '../../src/bridges/NativeKelpieBridge'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'

declare global {
  interface Window {
    __kelpieFixture: { grants: number; person: (value: string | null) => void;
      team: (value: string) => void; release: () => void; logoutFails: boolean;
      presentationClient?: string; presentationEnabled: boolean; acknowledgements: unknown[]; acknowledged: boolean }
  }
}

const PresentationHarness = () => {
  const available = useNativeKelpieAvailable()
  useNativeKelpiePresentation('dddddddd-0000-4000-8000-000000000001', available ? nativeKelpieClientId() : null)
  return null
}

/** Synthetic API only: production native providers still verify every grant directly with UOA. */
export const KelpieNativeFixtureProvider = ({ children }: { children: ReactNode }) => {
  const [scenario] = useState(() => new URLSearchParams(location.search).get('state'))
  const [person, setPerson] = useState<string | null>('fixture-person')
  const [team, setTeam] = useState('fixture-team')
  const localBrowser = new URLSearchParams(location.search).has('local-browser')
  const assistant = new URLSearchParams(location.search).has('assistant')
  useEffect(() => {
    window.__kelpieFixture = { grants: 0, person: setPerson, team: setTeam,
      release: () => undefined, logoutFails: scenario === 'logout-error',
      presentationEnabled: !new URLSearchParams(location.search).has('hold-presentation'),
      acknowledgements: [], acknowledged: false }
  }, [scenario])
  const auth = { token: assistant ? 'synthetic-fixture-token' : undefined, me: person ? {
    user: { id: person, displayName: person === 'fixture-person' ? 'Alex' : 'Robin' },
    auth: { uoaSubject: localBrowser ? person + '-uoa' : undefined },
    context: { organizationId: 'fixture-org', teamId: team },
  } : null,
    readCurrentAccountSlot: () => 'fixture-slot', logout: async () => {
      if (window.__kelpieFixture.logoutFails) throw new Error('Fixture logout unavailable')
      setPerson(null)
      return 'signed-out'
    },
  } as unknown as AuthSessionContextValue
  const api = { get: async (path: string) => {
    const url = new URL(path, location.origin)
    if (url.pathname !== '/api/v1/integrations/kelpie/presentations') throw new Error('Unexpected fixture read')
    const fixture = window.__kelpieFixture
    fixture.presentationClient = url.searchParams.get('clientId') ?? undefined
    return { requests: fixture.presentationEnabled && !fixture.acknowledged ? [{
      id: 'dddddddd-0000-4000-8000-000000000088', clientId: fixture.presentationClient,
      threadId: url.searchParams.get('threadId'), expiresAt: new Date(Date.now() + 15_000).toISOString(),
    }] : [] }
  }, post: async (path: string, body?: unknown) => {
    if (path.startsWith('/api/v1/integrations/kelpie/presentations/')) {
      const fixture = window.__kelpieFixture
      fixture.acknowledgements.push(body)
      fixture.acknowledged = (body as { status: string }).status === 'failed' || fixture.acknowledgements.length > 1
      return { acknowledged: fixture.acknowledged }
    }
    if (path !== '/api/v1/integrations/kelpie/session') throw new Error('Unexpected fixture request')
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
      <NativeKelpieBridge />{assistant ? <PresentationHarness /> : null}<span hidden data-testid="fixture-person">{person}</span>{children}
    </ToastProvider>
  </ApiClientProvider></AuthSessionContext.Provider>
}
