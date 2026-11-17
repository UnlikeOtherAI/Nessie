import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ScopeRequestCard } from '../../src/components/features/channels/ScopeRequestCard'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

/** The in-chat Microsoft cards: no Microsoft account yet, then an account without the Teams permission. */
await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw Error('Missing fixture root')
createRoot(root).render(<BrowserRouter>
  <div className="grid max-w-2xl gap-4 bg-[color:var(--bg)] p-6 text-[color:var(--tx)]">
    <ScopeRequestCard metadata={{ card: { capabilityId: 'outlook.calendar.read', kind: 'microsoft_scope_request', remedy: 'connect' } }} />
    <ScopeRequestCard metadata={{ card: { capabilityId: 'teams.chats.send', kind: 'microsoft_scope_request', remedy: 'grant' } }} />
  </div>
</BrowserRouter>)
