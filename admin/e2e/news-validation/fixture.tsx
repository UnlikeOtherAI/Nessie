import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { BannerEditor } from '../../src/components/features/announcements/BannerEditor'
import { NewsEditorDialog } from '../../src/components/features/announcements/NewsEditorDialog'
import type { ArticleInput } from '../../src/facades/announcements/hooks'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
const mode = params.get('mode')
const first = params.get('first')
const article = {
  id: '00000000-0000-4000-8000-000000000001', title: 'Original', body: 'Body', imageUrl: null,
  youtubeUrl: null, youtubeId: null, publishedAt: null, publicationVersion: null,
  createdAt: '2026-12-01T12:00:00Z', updatedAt: '2026-12-01T12:00:00Z',
}
const creates: ArticleInput[] = []
const updates: { path: string; input: ArticleInput | { active: boolean } }[] = []
let release: () => void
const held = new Promise<void>((resolve) => { release = resolve })
const client = {
  delete: async () => { throw new Error('Delete refused') },
  get: async () => null,
  getPage: async () => ({ data: [], meta: { total: 0, hasMore: false } }),
  patch: async () => ({}),
  post: async (_path: string, input: ArticleInput) => { creates.push(input); return article },
  postPage: async () => ({ data: [], meta: { total: 0, hasMore: false } }),
  put: async (path: string, input: ArticleInput | { active: boolean }) => {
    updates.push({ path, input })
    if (updates.length === 1 && first === 'hold') await held
    if (updates.length === 1 && first === 'refuse') throw new Error('Save refused')
    return article
  },
} as unknown as ApiClient
const auth = {
  readCurrentToken: () => null,
  refreshAccessToken: async () => null,
} as unknown as AuthSessionContextValue
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
Object.assign(window, { __newsFixture: {
  writes: () => creates.length + updates.length, creates, updates, release: () => release(),
} })
const Fixture = () => {
  const [open, setOpen] = useState(true)
  return <main className="min-h-screen bg-[var(--main)] p-6 text-[var(--tx)]">
    <output data-testid="post-count">{creates.length}</output>
    {mode === 'strip' ? <BannerEditor banner={{
      active: false, id: 'current', linkUrl: null, revision: '1', text: 'Strip', updatedAt: article.updatedAt,
    }} /> : open ? <NewsEditorDialog article={mode === 'edit' ? article : null} onClose={() => setOpen(false)}
      onCreated={() => setOpen(false)} onDeleted={() => setOpen(false)} /> : null}
  </main>
}
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={auth}>
      <ApiClientProvider client={client}><Fixture /></ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
))
