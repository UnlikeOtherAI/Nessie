import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { installFixtureSession } from '../support/fixture-session'
import { TopBarSearch } from '../../src/layouts/admin-shell/TopBarSearch'
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Popover } from '../../src/components/overlays/Popover'
import { ContextMenu } from '../../src/components/overlays/ContextMenu'
import { useContextMenu } from '../../src/components/overlays/useContextMenu'
import { Dialog } from '../../src/components/shared/Dialog'
import { RecentChannelsControl } from '../../src/layouts/admin-shell/topbar-navigation'
import { TransientMenuProvider } from '../../src/layouts/admin-shell/TransientMenuContext'
import { TabBar } from '../../src/components/primitives/TabBar'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const panelClass = 'grid max-w-[260px] gap-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3 shadow-lg'
const Fixture = () => {
  const [menu, setMenu] = useState(false)
  const [child, setChild] = useState(false)
  const [dialog, setDialog] = useState(false)
  const [higher, setHigher] = useState(false)
  const [count, setCount] = useState(0)
  const [presses, setPresses] = useState(0)
  const [choice, setChoice] = useState('one')
  const anchor = useRef<HTMLButtonElement>(null)
  const childAnchor = useRef<HTMLButtonElement>(null)
  const modalAnchor = useRef<HTMLButtonElement>(null)
  const contextAnchor = useRef<HTMLButtonElement>(null)
  const context = useContextMenu()
  const [modalMenu, setModalMenu] = useState(false)
  const act = () => setCount((value) => value + 1)
  return <main className="space-y-6 p-6" data-ready="true">
    <h1>Outside press</h1>
    <button className="admin-btn" onClick={() => setMenu(!menu)} ref={anchor}>Open menu</button>
    {menu ? <Popover anchorRef={anchor} className={panelClass} label="Account actions"
      onClose={() => setMenu(false)} open role="menu">
      <button className="admin-btn" onClick={act}>Menu choice</button>
      <button className="admin-btn" onClick={() => setChild(!child)} ref={childAnchor}>Submenu</button>
      <button className="admin-btn" onClick={() => setHigher(true)}>Open higher dialog</button>
      <Popover anchorRef={childAnchor} className={panelClass} label="Child actions"
        onClose={() => setChild(false)} open={child} placement="right" role="menu">
        <button className="admin-btn" onClick={act}>Child choice</button>
      </Popover>
    </Popover> : null}
    <section className="space-y-4" style={{ marginTop: 240 }}>
    <RecentChannelsControl />
    <TopBarSearch />
    <div style={{ width: 180 }}><TabBar ariaLabel="Sections" items={[
      { label: 'First long section', value: 'one' }, { label: 'Second long section', value: 'two' },
    ]} onChange={setChoice} value={choice} /></div>
    <button className="admin-btn" onClick={act} onPointerDown={() => setPresses((value) => value + 1)}>
      Underlying row
    </button>
    <a className="block" href="#destination">Underlying link</a>
    <input aria-label="Underlying input" className="admin-input" />
    <button className="admin-btn" onClick={() => setDialog(true)}>Open dialog</button>
    <button className="admin-btn" onClick={() => context.openFor(contextAnchor.current!)}
      ref={contextAnchor}>Context actions</button>
    <ContextMenu anchor={context.anchor} items={[
      { id: 'action', kind: 'item', label: 'Context choice', onSelect: act },
    ]} label="Row actions" onClose={context.close} returnFocusRef={contextAnchor} />
    </section>
    <output data-count>{count}</output><output data-presses>{presses}</output><output data-choice>{choice}</output>
    <Dialog onClose={() => setDialog(false)} open={dialog} title="Owner dialog">
      <button className="admin-btn" onClick={() => setModalMenu(!modalMenu)} ref={modalAnchor}>Dialog menu</button>
      <button className="admin-btn" onClick={act}>Dialog action</button>
      <Popover anchorRef={modalAnchor} className={panelClass} label="Dialog choices"
        onClose={() => setModalMenu(false)} open={modalMenu} role="menu">
        <button className="admin-btn" onClick={act}>Modal choice</button>
      </Popover>
    </Dialog>
    <Dialog onClose={() => setHigher(false)} open={higher} title="Higher dialog">
      <button className="admin-btn" onClick={act}>Higher action</button>
    </Dialog>
  </main>
}
const session = installFixtureSession(null)
await initializeLocalization()
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const client = {
  get: async (url: string) => url.startsWith('/api/v1/integrations/apps') ? { apps: [], pagination: { total: 0 } } : [],
  post: async () => [],
  getPage: async () => ({ data: [], pagination: { nextCursor: null } }),
} as unknown as ApiClient
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><AuthSessionContext.Provider value={session}><ApiClientProvider client={client}>
    <MemoryRouter><LocalBackProvider><TransientMenuProvider>
      <Fixture />
    </TransientMenuProvider></LocalBackProvider></MemoryRouter>
  </ApiClientProvider></AuthSessionContext.Provider></QueryClientProvider>,
)
