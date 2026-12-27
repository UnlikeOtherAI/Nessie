import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { MeResponseSchema } from '@nessie/schemas'
import '../../src/styles.css'
import { canCreateTicketIn } from '../../src/facades/boards/ticket-destination'
import i18n, { catalogBackend, localizationOptions } from '../../src/i18n/i18n'
import { CreateMenuTrigger } from '../../src/layouts/admin-shell/CreateMenuTrigger'
import { TransientMenuProvider } from '../../src/layouts/admin-shell/TransientMenuContext'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'

const scope = new URLSearchParams(window.location.search).get('scope')
const projects = scope === 'no-destination' ? [] : [{
  archivedAt: scope === 'archived' ? '2026-12-01T00:00:00Z' : null,
  viewerCanWrite: scope !== 'read-only',
}]
const me = MeResponseSchema.parse({
  auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  context: {
    bootstrapMode: false, organizationId: '10000000-0000-4000-8000-000000000001',
    projectId: '10000000-0000-4000-8000-000000000002', teamId: '10000000-0000-4000-8000-000000000003',
    allowedSections: scope === 'restricted' ? [] : scope === 'guest' ? ['projects'] : ['projects', 'admin'],
    standing: scope === 'guest' ? 'guest' : undefined,
  },
  session: { issuedAt: '2026-09-20T09:00:00.000Z', sessionId: '10000000-0000-4000-8000-000000000004' },
  user: { displayName: 'Preview', email: 'preview@example.test',
    id: '10000000-0000-4000-8000-000000000005', roleIds: ['member'] },
})

const rail: React.CSSProperties = {
  alignItems: 'center',
  background: 'var(--rail)',
  display: 'flex',
  flexDirection: 'column',
  height: '100vh',
  justifyContent: 'flex-end',
  paddingBottom: 54,
  width: 65,
}

const workspace: React.CSSProperties = {
  background: 'linear-gradient(120deg, var(--sb), var(--main))',
  flex: 1,
  height: '100vh',
  overflow: 'hidden',
  padding: 30,
}

const Preview = () => {
  const [selected, setSelected] = useState('')
  const location = useLocation()
  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <aside style={rail}>
        <CreateMenuTrigger
          onCreateAgent={() => setSelected('Agent')}
          onCreateChannel={() => setSelected('Channel')}
          onCreateMessage={() => setSelected('Message')}
          onCreateProject={() => setSelected('Project')}
          onCreateTicket={projects.some(canCreateTicketIn) ? () => setSelected('Ticket') : undefined}
        />
      </aside>
      <main style={workspace}>
        <h1 style={{ color: 'var(--tx)', fontSize: 28, fontWeight: 700 }}>Agents</h1>
        <p style={{ color: 'var(--tx3)', marginTop: 10 }}>Your workspace</p>
        <output aria-label="Last action">{selected}</output>
        <output aria-label="Route">{location.pathname}{location.search}</output>
        <div style={{ background: 'var(--accent-soft)', borderRadius: 20, height: 310, marginTop: 160, padding: 30, width: 360 }}>
          <div style={{ background: 'var(--accent)', borderRadius: 16, height: 68, marginTop: 40, width: 220 }} />
          <div style={{ color: 'var(--tx)', fontSize: 18, fontWeight: 700, marginTop: 14 }}>Project updates</div>
          <div style={{ color: 'var(--tx2)', marginTop: 12 }}>Review the new proposal</div>
          <div style={{ color: 'var(--tx2)', marginTop: 12 }}>Share notes with the team</div>
        </div>
      </main>
    </div>
  )
}

// Only the selected identity is read. No login or action leaves this fixture.
await i18n.use(catalogBackend).use(initReactI18next).init(localizationOptions('en-GB'))
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
    <MemoryRouter initialEntries={['/agents']}>
      <LocalBackProvider>
        <TransientMenuProvider><Preview /></TransientMenuProvider>
      </LocalBackProvider>
    </MemoryRouter>
  </AuthSessionContext.Provider>,
)
