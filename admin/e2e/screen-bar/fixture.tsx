import { usePhoneLayout } from '../../src/navigation/mobile-shell'
import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ScreenBarLayerProvider } from '../../src/navigation/ScreenBarLayer'
import { currentScreenLayerKey, screenBarFor, publishCurrentLayerKey } from '../../src/navigation/screen-bar'
import { NativePhoneNavigationBridge } from '../../src/layouts/admin-shell/NativePhoneNavigationBridge'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { buildShellItems } from '../../src/layouts/admin-shell/shell-items'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'
import { TransientMenuProvider } from '../../src/layouts/admin-shell/TransientMenuContext'
import { NativeScreenBarMenu } from '../../src/layouts/admin-shell/NativeScreenBarMenu'
import { NativeTabMenu } from '../../src/layouts/admin-shell/NativeTabMenu'
import { NativeShellFixture } from './NativeShellFixture'

const ROOT = new URLSearchParams(window.location.search).get('fixture') === 'other-root'
  ? 'projects:0:root' : 'channels:0:root'
const DETAIL = 'channels:1:detail'
const fixture = new URLSearchParams(window.location.search).get('fixture')
const stage = fixture === 'stage'
const rootPath = fixture === 'other-root' ? '/projects' : '/channels'
const target = window as Window & { __screenBarEvents?: string[]; __screenBarReady?: (layer: string) => boolean }
target.__screenBarEvents = []
target.__screenBarReady = (layer) => currentScreenLayerKey() === layer
  && Boolean(screenBarFor(layer)?.bar.items.some((item) => item.id === 'options'))
const record = (event: string) => target.__screenBarEvents?.push(event)

const Fixture = () => {
  const phoneLayout = usePhoneLayout()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [panel, setPanel] = useState(fixture === 'panel')
  const [disabled, setDisabled] = useState(false)
  const [archived, setArchived] = useState(false)
  const [focus, setFocus] = useState(false)
  const [generation, setGeneration] = useState(0)
  const root = pathname === rootPath
  const detailLayer = pathname === '/channels/room' ? DETAIL : 'fixture:destination'
  useLayoutEffect(() => { publishCurrentLayerKey(root ? ROOT : detailLayer) }, [detailLayer, root])
  useLayoutEffect(() => {
    const bridge = (window as Window & {
      ReactNativeWebView?: { postMessage: (raw: string) => void }
    }).ReactNativeWebView
    bridge?.postMessage(JSON.stringify({ type: 'nessie:route', path: pathname }))
    bridge?.postMessage(JSON.stringify({ type: 'nessie:team', name: 'Example team', teamAvatarUrl: null, teamAvatarRevision: 0 }))
    bridge?.postMessage(JSON.stringify({ type: 'nessie:account', userName: 'nav-e2e@example.com', userAvatarUrl: null,
      userPresence: 'online', userFocusMode: false, language: 'en-GB', userStatusEmoji: null }))
  }, [pathname])
  const shellItems = buildShellItems({
    labels: { recents: 'Recent channels', emptyRecents: 'Empty', alerts: 'Alerts', focus: 'Focus', account: 'Account menu',
      directMessageTitle: 'Direct message', groupConversationTitle: 'Group conversation' },
    recents: [{ id: 'room', label: 'Room' }], unreadCount: 3, focusEnabled: focus, focusUpdating: false,
    onNavigate: (path) => { record(path); navigate(path) }, onToggleFocus: () => { setFocus((value) => !value); record('focus') },
    onAccount: () => record('account'), onTeam: (left) => record(`team:${left}`),
  })
  return (
    <ShellStateProvider value={{ onCreateAgent: () => {}, onCreateChannel: () => {}, onLogout: () => {},
      onSelectAgent: () => {}, openDrawer: () => {}, controls: { team: <button onClick={() => shellItems.handlers.team?.()} type="button">Example team</button>,
        account: <button onClick={() => shellItems.handlers.account?.()} type="button">Account menu</button> },
      rootItemsEnabled: phoneLayout, teamLabel: 'Example team', shellItems }}>
      <NativePhoneNavigationBridge />
      <NativeScreenBarMenu />
      <NativeTabMenu />
      <NativeShellFixture items={shellItems} />
      <main data-fixture-path={pathname} className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
        <div style={{ display: root ? undefined : 'none' }}>
          <ScreenBarLayerProvider layerKey={ROOT}>
            <Routes location={rootPath}><Route path="*" element={
              <ScreenHeader title={fixture === 'other-root' ? 'Projects' : 'Channels'} actions={fixture ? [] : [{ id: 'shared', label: 'Root action', priority: 50,
                onSelect: () => record('root') }]} />
            } /></Routes>
          </ScreenBarLayerProvider>
        </div>
        {!root ? <ScreenBarLayerProvider layerKey={detailLayer}>
          <ScreenHeader role={stage ? 'panel' : 'screen'} title={stage ? 'Edit document' : 'Room'} subtitle="Connected account" onBack={() => navigate(rootPath)} flowOwnsBack
            actions={[
              { id: 'shared', label: 'Detail action', icon: 'star', selected: true, tone: 'danger', priority: 100, primary: true, disabled,
                onSelect: () => record(`detail:${generation}`) },
              { id: 'options', label: 'Options', icon: 'settings', priority: 50, kind: 'menu', items: [
                { id: 'option', label: 'Option', icon: 'check', checked: true, checkbox: true, detail: 'Selected detail', onSelect: () => record('option') },
                { id: 'disabled-option', label: 'Unavailable', icon: 'lock', disabled: true, onSelect: () => record('disabled-option') },
                { id: 'separator', kind: 'separator' }, { id: 'note', kind: 'note', label: 'A note' },
              ] },
              { id: 'link', label: 'Related channel', priority: 45, kind: 'link', icon: 'link', href: '/channels/linked' },
              { id: 'submit', label: 'Save', icon: 'check', priority: 40, submit: true, form: 'screen:bar:form', onSelect: () => {} },
              { id: 'toggle', label: 'Archived', priority: 30, kind: 'toggle', checked: archived,
                onChange: (checked) => { setArchived(checked); record(`toggle:${checked}`) } },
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
createRoot(element).render(<MemoryRouter initialEntries={[fixture && !['channels-root', 'other-root'].includes(fixture) ? '/channels/room' : rootPath]}><LocalBackProvider>
  <PhoneNavigationProvider><TransientMenuProvider><Fixture /></TransientMenuProvider></PhoneNavigationProvider>
</LocalBackProvider></MemoryRouter>)
