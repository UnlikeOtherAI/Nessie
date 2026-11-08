import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { SiteAgentChat } from '../../src/components/shared/SiteAgentChat'
import { PairingDecision, useGrantedScopes } from '../../src/components/features/paired-agents/PairingDecision'
import type { AgentAccessScope } from '../../src/facades/agent-access/hooks'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { SiteAgentContext, type SiteAgentContextValue } from '../../src/providers/site-agent-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const state = new URLSearchParams(location.search).get('state') ?? 'markdown'
const text = state === 'overflow' ? [
  '## Long output', '```text\n' + 'long-result-'.repeat(60) + '\n```',
  '| Reference | Result |\n| --- | --- |\n| ' + 'reference-'.repeat(60) + ' | 5 |',
  '![blocked remote image](https://attacker.example/pixel)',
  '![blocked private image](/api/attachments/22222222-2222-4222-8222-222222222222)',
  '<script>alert("must stay inert")</script>', '```mermaid\ngraph TD; A-->B\n```',
].join('\n\n') : [
  '## Current stock', '**Five** units available. *One* proposal awaits your review.',
  '- Read stock\n- Prepare a proposal',
  '| Item | Quantity |\n| --- | --- |\n| Flour | 5 |',
  '```json\n{"stock":5,"proposal":"pending"}\n```',
  '[Open stock](https://example.com/stock)',
].join('\n\n')
const value: SiteAgentContextValue = {
  enabled: true, canTeach: false, procedureCandidate: null, mode: 'chat', setMode: () => undefined,
  show: () => undefined, fallbackOpen: true, closeFallback: () => undefined, registerRail: () => () => undefined,
  messages: [{ role: 'user', content: '**Check stock** and show the result.' }, { role: 'assistant', content: text }],
  screenshot: null, busy: false, error: null, send: async () => undefined, stop: () => undefined,
  saveProcedure: async () => undefined, saving: false, saved: null,
}
const requested: AgentAccessScope[] = state === 'coding-permissions'
  ? ['coding_sessions_read', 'coding_sessions_execute']
  : state === 'coding-execute-only' ? ['coding_sessions_execute'] : ['boards_read', 'website_tools']
const Permissions = () => {
  const [granted, setGranted] = useGrantedScopes(requested)
  return <main className="mx-auto max-w-xl p-5"><h1 className="mb-4 text-xl font-semibold">Connect a program</h1>
    <PairingDecision clientName={state.startsWith('coding-') ? 'Coding client' : 'Website tools client'}
      credentialExpiresAt="2027-01-15T12:00:00Z"
      requested={requested} granted={granted} onGrantedChange={setGranted}
      note="Review what this program may do before allowing access." />
  </main>
}
const Chat = () => {
  const [current] = useState(value)
  return <main data-presentation="product" style={{ width: 'min(100%, 480px)', height: '100dvh',
    marginInline: 'auto', padding: 16, display: 'flex', flexDirection: 'column' }}>
    <SiteAgentContext.Provider value={current}><SiteAgentChat presentation="product" assistantName="Your Guy" />
    </SiteAgentContext.Provider></main>
}
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <AuthSessionContext.Provider value={{ me: null } as AuthSessionContextValue}>
      {['permissions', 'coding-permissions', 'coding-execute-only'].includes(state) ? <Permissions /> : <Chat />}
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
