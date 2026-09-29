// The sidebar menu drawing all six menus from models (`models.tsx`), with no
// product surface involved: the component, the real stylesheet, and a stand-in
// for whoever remembers what is open.
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { SidebarMenu, type SidebarMenuExpansionController } from '../../src/components/shared/sidebar-menu'
import '../../src/styles.css'
import { CLOSED_GROUPS, MENUS, type MenuSizes } from './models'

const shell = 'ReactNativeWebView' in window
const sizes: MenuSizes = { picture: shell ? 22 : 20 }

const client = {
  get: async () => [],
  getPage: async () => ({ data: [], meta: { hasMore: false } }),
} as unknown as ApiClient

const Menu = ({ menu }: { menu: (typeof MENUS)[number] }) => {
  // Groups are open unless named closed; rows and folds are closed unless
  // named open. A press flips whichever it is.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set())
  const expansion = useMemo<SidebarMenuExpansionController>(() => {
    const startsOpen = (id: string) =>
      (id.startsWith('group:') ? !CLOSED_GROUPS.includes(id) : menu.open.includes(id))
    return {
      isExpanded: (id) => startsOpen(id) !== flipped.has(id),
      toggle: (id) => setFlipped((current) => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    }
  }, [flipped, menu.open])
  return (
    <div data-menu-column={menu.state} style={{ width: shell ? 390 : 260 }}>
      <SidebarMenu expansion={expansion} model={menu.model(sizes)} />
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <QueryClientProvider client={new QueryClient()}>
    <ApiClientProvider client={client}>
      <MemoryRouter>
        <main style={{ alignItems: 'flex-start', display: 'flex', gap: 24, padding: 24 }}>
          {MENUS.map((menu) => <Menu key={menu.state} menu={menu} />)}
        </main>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
