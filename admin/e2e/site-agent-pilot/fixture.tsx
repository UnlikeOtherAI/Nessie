import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { SiteAgentChatInput, SiteAgentChatResponse } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, Link, Outlet, RouterProvider, useLocation } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { SiteAgentProvider } from '../../src/providers/SiteAgentProvider'
import { SiteAgentFallbackRail } from '../../src/components/shared/SiteAgentFallbackRail'
import { HelpButton, HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../src/components/shared/HelpRail'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { Dialog } from '../../src/components/shared/Dialog'

type QueuedAnswer = Partial<SiteAgentChatResponse> & { target?: string; hold?: boolean }
type NativeFixtureTool = { name: string; description: string; inputSchema: Record<string, unknown>
  execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown> }
const nativeTools = new Map<string, NativeFixtureTool>()
const state = { requests: [] as SiteAgentChatInput[], pages: [] as unknown[], saves: [] as unknown[],
  answers: [] as QueuedAnswer[], tools: nativeTools, release: null as (() => void) | null,
  team: () => undefined as void }
Object.assign(window, { __siteAgentFixture: state })
if (new URLSearchParams(location.search).get('native') !== 'absent') {
  const context = Object.assign(new EventTarget(), {
    registerTool: async (
      tool: NativeFixtureTool, owner: { signal: AbortSignal },
    ) => {
      nativeTools.set(tool.name, tool)
      context.dispatchEvent(new Event('toolchange'))
      owner.signal.addEventListener('abort', () => {
        nativeTools.delete(tool.name)
        context.dispatchEvent(new Event('toolchange'))
      }, { once: true })
    },
    getTools: async () => [...nativeTools.values()].map((tool) => ({ ...tool, window, origin: location.origin })),
    executeTool: async (tool: NativeFixtureTool, input: unknown, options: { signal: AbortSignal }) => {
      const current = nativeTools.get(tool.name)
      if (!current) throw new Error('Fixture native tool is unavailable')
      return JSON.stringify(await current.execute(input, options))
    },
  })
  Object.defineProperty(document, 'modelContext', { value: context })
}

const client = {
  get: async () => ({ enabled: true, canTeach: true }),
  post: async (path: string, input: SiteAgentChatInput, _headers: unknown, _schema: unknown,
    options?: { signal?: AbortSignal }) => {
    if (path === '/api/site-agent/page') { state.pages.push(input); return input }
    if (path === '/api/site-agent/procedures') { state.saves.push(input); return { status: 'saved' } }
    if (path !== '/api/site-agent/chat') throw new Error(`Unexpected fixture request ${path}`)
    state.requests.push(input)
    const queued = state.answers.shift() ?? { reply: 'Ready.' }
    if (queued.hold) await new Promise<void>((resolve, reject) => {
      state.release = resolve
      options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
    const { target, hold, ...answer } = queued
    void hold
    if (target && answer.action) {
      const inventory = JSON.parse(input.page.text.split('\n\nPage:\n')[0]!.slice('Controls:\n'.length))
      const control = inventory.controls.find((item: { name: string }) => item.name === target)
      if (!control) throw new Error(`Missing fixture target ${target}`)
      answer.action = { name: 'page_click', arguments: { ref: control.ref } }
    }
    return { pageEpoch: input.page.epoch, pageInstanceId: (input.page as { instanceId?: string }).instanceId,
      observationId: crypto.randomUUID(), canTeach: true, ...answer }
  },
} as unknown as ApiClient

const FixtureShell = () => {
  const [team, setTeam] = useState(1)
  state.team = () => setTeam((current) => current + 1)
  return <SiteAgentProvider key={team}><SiteAgentFallbackRail /><Outlet /></SiteAgentProvider>
}

const FixturePageContent = ({ showHelp }: { showHelp?: () => void }) => {
  const route = useLocation()
  const [name, setName] = useState('Draft')
  const [queue, setQueue] = useState('inbox')
  const [count, setCount] = useState(0)
  const [dialog, setDialog] = useState(false)
  const projects = route.pathname === '/projects'
  useEffect(() => { document.title = projects ? 'Projects' : 'Site agents' }, [projects])
  const body = <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={projects ? 'Projects' : 'Site agents'} />
    <div className="admin-page-body flex-1 overflow-y-auto p-5">
      <div className="grid max-w-md gap-4">
        {showHelp ? <HelpButton onClick={showHelp} /> : null}
        <p>Prepare a draft using the controls on this page.</p>
        <Link className="admin-button admin-button-secondary" to={projects ? '/admin/site-agents' : '/projects'}>
          {projects ? 'Site agents' : 'Open projects'}
        </Link>
        <label>Draft name<input className="admin-input block w-full" value={name}
          onChange={(event) => setName(event.target.value)} /></label>
        <label>Queue<select className="admin-select block w-full" value={queue}
          onChange={(event) => setQueue(event.target.value)}>
          <option value="inbox">Inbox</option><option value="later">Later</option>
          <option hidden value="hidden-secret">Hidden option secret</option>
          <option data-nessie-private value="private-secret">Private option secret</option>
        </select></label>
        <button className="admin-button admin-button-secondary" onClick={() => setCount((current) => current + 1)}>
          Press counter
        </button>
        <p data-testid="fixture-count">{count}</p>
        <button className="admin-button admin-button-secondary" onClick={() => setDialog(true)}>Review draft</button>
        <div hidden><button>Hidden page secret</button></div>
        <div inert><button>Retained page secret</button></div>
        <div data-nessie-private>Private content secret</div>
        <input aria-label="Password field" type="password" value="Password secret" readOnly />
        <input aria-label="Card field" autoComplete="section-billing cc-number" value="Card secret" readOnly />
        <div style={{ height: 1200 }}>Scrollable page content.</div>
      </div>
    </div>
    <Dialog onClose={() => setDialog(false)} open={dialog} title="Review draft">
      <p>Only this dialog is readable while it is open.</p>
      <button className="admin-button admin-button-primary" onClick={() => setDialog(false)}>Finish review</button>
    </Dialog>
  </div>
  return body
}

const FixtureHelpPage = () => {
  const rail = useHelpRail('site-agent-fixture', false)
  return <HelpRailLayout open={rail.open} wide={rail.wide} onClose={() => rail.setOpen(false)}
    rail={<HelpRail id="fixture-help" onClose={() => rail.setOpen(false)}>
      <HelpRailSection title="Preparing a draft">Choose its queue, then review the draft.</HelpRailSection>
    </HelpRail>}><FixturePageContent showHelp={() => rail.setOpen(true)} /></HelpRailLayout>
}

const router = createMemoryRouter([{ element: <FixtureShell />, children: [
  { path: '/admin/site-agents', element: <FixtureHelpPage /> },
  { path: '/projects', element: <FixturePageContent /> },
  { path: '/unsupported', element: <FixturePageContent /> },
] }], { initialEntries: ['/admin/site-agents'] })
Object.assign(state, { navigate: (path: string) => router.navigate(path) })
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ApiClientProvider client={client}>
      <LocalBackProvider><RouterProvider router={router} /></LocalBackProvider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
