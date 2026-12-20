import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { App } from '../vendor/builderella/App'
import { applyTheme, readTheme } from '../vendor/builderella/lib/theme'
import { connectDashboard } from './transport'
import '../vendor/builderella/styles.css'

// This document has its own module graph, memory-only sign-in, query cache,
// history and event stream. Replacing the frame destroys them together.
function start(event: MessageEvent) {
  if (event.source !== window.parent || window.parent === window || event.origin !== location.origin
    || !event.ports[0] || event.data?.type !== 'builderella') return
  window.removeEventListener('message', start)
  applyTheme(readTheme())
  connectDashboard(event.data.host, event.ports[0])
  const client = new QueryClient({ defaultOptions: {
    queries: { staleTime: 2000, retry: false }, mutations: { retry: false },
  } })
  createRoot(document.getElementById('root')!).render(<QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>)
}
window.addEventListener('message', start)
