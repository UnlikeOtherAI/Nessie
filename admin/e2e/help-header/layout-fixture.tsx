import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { SiteAgentContext, SiteAgentDrawerContext, type SiteAgentContextValue } from '../../src/providers/site-agent-context'
import { SiteAgentGlobalRail } from '../../src/components/shared/SiteAgentGlobalRail'
import '../../src/styles.css'

const Fixture = () => {
  const params = new URLSearchParams(location.search)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(params.has('loading'))
  const [messages, setMessages] = useState<SiteAgentContextValue['messages']>([])
  const agent: SiteAgentContextValue = {
    enabled: true, canTeach: params.has('teaching'), mode: 'chat', setMode: () => undefined,
    show: () => setOpen(true), fallbackOpen: open, closeFallback: () => setOpen(false),
    registerRail: () => () => undefined, messages, screenshot: null, busy: false, error: null,
    send: async (content) => setMessages([{ role: 'user', content }, { role: 'assistant', content: 'Ready to help.' }]),
    stop: () => undefined, saveProcedure: async () => undefined, procedureCandidate: null, saving: false, saved: null,
  }
  const drawer = { ...agent, globalRail: true, ...(loading ? { mount: null,
    connection: { loading: true, retry: () => setLoading(false) } } : {}) }
  return <SiteAgentContext.Provider value={agent}><SiteAgentDrawerContext.Provider value={drawer}>
    <main className="flex h-dvh"><SiteAgentGlobalRail>
      <div className="p-5"><h1>Page assistant</h1><button type="button" className="admin-button"
        onClick={() => setOpen(true)}>Open assistant</button></div>
    </SiteAgentGlobalRail></main>
  </SiteAgentDrawerContext.Provider></SiteAgentContext.Provider>
}
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <BrowserRouter><Fixture /></BrowserRouter>,
))
