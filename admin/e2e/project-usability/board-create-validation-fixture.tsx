import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { BoardCreateDialog } from '../../src/components/features/projects/kanban/BoardCreateDialog'
import { initializeLocalization, LANGUAGE_STORAGE_KEY } from '../../src/i18n/i18n'
import '../../src/styles.css'

const query = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
const client = createApiClient({ baseUrl: '', token: 'board-create-validation-fixture' })
const Fixture = () => {
  const [created, setCreated] = useState('')
  return <main className="min-h-dvh bg-[var(--main)] p-8 text-[color:var(--tx)]">
    <BoardCreateDialog boards={[]} onClose={() => undefined} onCreated={(board) => setCreated(board.id)} open
      projectId="10000000-0000-4000-8000-000000000001" />
    <output aria-label="Created board" data-testid="created-board">{created}</output>
  </main>
}

window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en-GB')
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <QueryClientProvider client={query}>
      <ApiClientProvider client={client}>
        <Fixture />
      </ApiClientProvider>
    </QueryClientProvider>
  </MemoryRouter>,
)
