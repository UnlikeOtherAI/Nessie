import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { CircleImageCropper } from '../../src/components/shared/CircleImageCropper'
import { ColumnEdgeResizer } from '../../src/components/shared/ColumnEdgeResizer'
import { BrowserColumnResizeHandle } from '../../src/components/shared/column-browser/ColumnBrowserColumn'
import { SidePanelShell } from '../../src/components/shared/SidePanelShell'
import { ResizableSidebar } from '../../src/layouts/admin-shell/ResizableSidebar'
import { useSidePanelGeometry } from '../../src/hooks/useSidePanelGeometry'
import { EmailHtmlFrame } from '../../src/components/features/mailbox/EmailHtmlFrame'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu/SidebarMenu'
import { nothingFolds, type SidebarMenuRow } from '../../src/components/shared/sidebar-menu/model'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import { installCanvasBridge } from '../site-agent-canvases/bridge'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
const calls: unknown[] = []
const cropFile = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320">'
  + '<path fill="red" d="M0 0h320v320H0z"/><path fill="blue" d="M320 0h320v320H320z"/></svg>'],
'fixture.svg', { type: 'image/svg+xml' })
const Crop = () => {
  const [open, setOpen] = useState(true)
  const [busy, setBusy] = useState(false)
  Object.assign(window, { __readerFixture: { calls }, __cropBusy: setBusy })
  return <>{open ? <CircleImageCropper file={cropFile} busy={busy} onCancel={() => setOpen(false)}
    onSave={async (blob) => {
      const image = await createImageBitmap(blob)
      const canvas = document.createElement('canvas')
      canvas.width = image.width; canvas.height = image.height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      calls.push({ kind: 'save', width: image.width, height: image.height,
        center: [...context.getImageData(256, 256, 1, 1).data] })
      image.close(); setOpen(false)
    }} /> : <p>Crop closed</p>}</>
}
const Reader = () => {
  const [replaced, setReplaced] = useState(false)
  const long = Array.from({ length: 100 }, (_, index) => `<p>Row ${index} ordinary message text.</p>`).join('')
  const html = replaced ? '<p>Replacement message only.</p>' : '<p>Painted email introduction.</p>'
    + '<p data-nessie-private>Private child sentinel</p><p hidden>Hidden attribute sentinel</p>'
    + '<p style="display:none">Hidden CSS sentinel</p>'
    + '<p style="color:transparent">Transparent text sentinel</p>'
    + '<div style="height:0;overflow:hidden">Clipped child sentinel</div>'
    + '<p><a href="https://example.com/observed" target="_blank" rel="noopener noreferrer">Observed link</a></p>'
    + long + '<p>Offscreen footer sentinel</p>'
  return <>
    <button type="button" onClick={() => setReplaced(true)}>Replace message</button>
    <section aria-label="Current conversation" data-reader-scroll style={{ height: 250, overflow: 'auto' }}>
      <EmailHtmlFrame html={html} title="Current email" imagesLoaded={false} />
    </section>
    <iframe title="Unrelated frame" srcDoc="<p>Unrelated frame sentinel</p>" />
  </>
}
const Sidebar = () => {
  const [ids, setIds] = useState(['first', 'second', 'third', 'disabled'])
  const rows: SidebarMenuRow[] = ids.map((id) => ({ id, kind: 'row', label: `${id} mailbox`,
    disabled: id === 'disabled', onSelect: () => undefined }))
  Object.assign(window, { __readerFixture: { calls, ids } })
  return <div style={{ width: 320, height: 350 }}><SidebarMenu expansion={nothingFolds} model={{
    id: 'clients', frame: 'pane', label: 'Mailboxes', groups: [{ id: 'mail', items: { status: 'ready', items: rows,
      ...(params.has('readonly') ? {} : { reorder: { ids,
        onReorder: (next: string[]) => { calls.push({ kind: 'reorder', ids: next }); setIds(next) },
        handleLabel: (label: string) => `Move ${label}`, instructions: 'Use the arrow keys to reorder.',
        announcement: (label: string, position: number) => `${label} at ${position}`,
        cancelled: (label: string) => `${label} cancelled`,
      } }),
    } }],
  }} /></div>
}
const Separator = () => {
  const [width, setWidth] = useState(260)
  const geometry = useSidePanelGeometry('fixture.site-agent.panel')
  const kind = params.get('kind') ?? 'column'
  Object.assign(window, { __readerFixture: { calls, width } })
  const resize = (next: number, commit: boolean) => { calls.push({ next, commit }); setWidth(next) }
  const fixed = params.has('readonly')
  if (kind === 'sidebar') return <div style={{ display: 'flex', height: 300 }}>
    <ResizableSidebar section="comms" fixed={fixed}><p>Section sidebar</p></ResizableSidebar><p>Page</p>
  </div>
  if (kind === 'panel') return <div style={{ display: 'flex', height: 300, justifyContent: 'flex-end' }}>
    <SidePanelShell {...geometry} ariaLabel="Reader panel" isClosing={false} fill={fixed}
      resizePanelWithKeyboard={(next) => { calls.push({ next, commit: true }); geometry.resizePanelWithKeyboard(next) }}
      onClose={() => undefined}><p>Panel body</p></SidePanelShell>
  </div>
  return <div style={{ display: 'flex', height: 300 }}>
    <div style={{ position: 'relative', width }}><p>Resizable column</p>
      {!fixed && (kind === 'browser' ? <BrowserColumnResizeHandle width={width} min={180} max={500} onResize={resize} />
        : <ColumnEdgeResizer edge="end" label="Resize column" width={width} min={180} max={500} onResize={resize} />)}
    </div><p>Adjacent content</p>
  </div>
}
const App = () => <LocalBackProvider><main data-ready style={{ padding: 20 }}>
  {params.get('surface') === 'mail' ? <Reader /> : params.get('surface') === 'sidebar' ? <Sidebar />
    : params.get('surface') === 'separator' ? <Separator /> : <Crop />}
</main></LocalBackProvider>
const router = createMemoryRouter([{ path: '*', element: <App /> }])
Object.assign(window, { __readerRouter: router })
installCanvasBridge()
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}>
  <ApiClientProvider client={{ get: async () => [] } as unknown as ApiClient}>
    <RouterProvider router={router} />
  </ApiClientProvider>
</QueryClientProvider>)
