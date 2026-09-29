import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ScreenBarLayerProvider } from '../../src/navigation/ScreenBarLayer'
import { publishCurrentLayerKey } from '../../src/navigation/screen-bar'
import { NativePhoneNavigationBridge } from '../../src/layouts/admin-shell/NativePhoneNavigationBridge'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ShellStateProvider } from '../../src/layouts/admin-shell/ShellStateContext'
import { buildShellItems } from '../../src/layouts/admin-shell/shell-items'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const ROOT = 'channels:0:root'
const DETAIL = 'channels:1:detail'
const fixture = new URLSearchParams(window.location.search).get('fixture')
const stage = fixture === 'stage'
const target = window as Window & { __screenBarEvents?: string[] }
target.__screenBarEvents = []
const record = (event: string) => target.__screenBarEvents?.push(event)

const Fixture = () => {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [panel, setPanel] = useState(fixture === 'panel')
  const [disabled, setDisabled] = useState(false)
  const [generation, setGeneration] = useState(0)
  const root = pathname === '/channels'
  useLayoutEffect(() => { publishCurrentLayerKey(root ? ROOT : DETAIL) }, [root])
  const shellItems = buildShellItems({
    labels: { recents: 'Recent channels', emptyRecents: 'Empty', alerts: 'Alerts', focus: 'Focus', account: 'Account menu' },
    recents: [{ id: 'room', label: 'Room' }], unreadCount: 3, focusEnabled: false, focusUpdating: false,
    onNavigate: (path) => { record(path); navigate(path) }, onToggleFocus: () => record('focus'),
    onAccount: () => record('account'), onTeam: (left) => record(`team:${left}`),
  })
  return (
    <ShellStateProvider value={{ onCreateAgent: () => {}, onCreateChannel: () => {}, onLogout: () => {},
      onSelectAgent: () => {}, openDrawer: () => {}, showHeaderAccountMenu: false,
      rootItemsEnabled: window.innerWidth < 600, teamLabel: 'Example team', shellItems }}>
      <NativePhoneNavigationBridge />
      <main className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
        <div style={{ display: root ? undefined : 'none' }}>
          <ScreenBarLayerProvider layerKey={ROOT}>
            <Routes location="/channels"><Route path="*" element={
              <ScreenHeader title="Channels" actions={[{ id: 'shared', label: 'Root action', priority: 50,
                onSelect: () => record('root') }]} />
            } /></Routes>
          </ScreenBarLayerProvider>
        </div>
        {!root ? <ScreenBarLayerProvider layerKey={DETAIL}>
          <ScreenHeader role={stage ? 'panel' : 'screen'} title={stage ? 'Edit document' : 'Room'} subtitle="Connected account" onBack={() => navigate('/channels')} flowOwnsBack
            actions={[
              { id: 'shared', label: 'Detail action', priority: 100, primary: true, disabled,
                onSelect: () => record(`detail:${generation}`) },
              { id: 'options', label: 'Options', priority: 50, kind: 'menu', items: [
                { id: 'option', label: 'Option', onSelect: () => record('option') },
                { id: 'separator', kind: 'separator' }, { id: 'note', kind: 'note', label: 'A note' },
              ] },
              { id: 'submit', label: 'Save', priority: 40, submit: true, form: 'screen:bar:form', onSelect: () => {} },
              { id: 'toggle', label: 'Archived', priority: 30, kind: 'toggle', checked: false,
                onChange: (checked) => record(`toggle:${checked}`) },
            ]} />
          {panel ? <ScreenHeader role="panel" title="Browser" subtitle="Live view" flowOwnsBack
            onBack={() => setPanel(false)} actions={[{ id: 'shared', label: 'Panel action', priority: 100,
              onSelect: () => record('panel') }]} /> : null}
        </ScreenBarLayerProvider> : null}
        <div className="flex flex-wrap gap-2 p-4">
          <button onClick={() => navigate('/channels/room')} type="button">Open detail</button>
          <button onClick={() => setPanel((value) => !value)} type="button">Toggle panel</button>
          <button onClick={() => setDisabled((value) => !value)} type="button">Toggle disabled</button>
          <button onClick={() => setGeneration((value) => value + 1)} type="button">New handler</button>
        </div>
        <form id="screen:bar:form" onSubmit={(event) => { event.preventDefault(); record('submit') }} />
      </main>
    </ShellStateProvider>
  )
}

await initializeLocalization()
const element = document.getElementById('root')
if (!element) throw new Error('Missing fixture root')
createRoot(element).render(<MemoryRouter initialEntries={[fixture && fixture !== 'channels-root' ? '/channels/room' : '/channels']}><LocalBackProvider>
  <PhoneNavigationProvider><Fixture /></PhoneNavigationProvider>
</LocalBackProvider></MemoryRouter>)
