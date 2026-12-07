import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import { HtmlFileViewer } from '../../src/components/features/knowledge/HtmlFileViewer'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { sampleHtml } from './sample.mjs'
import '../../src/styles.css'

const folder = { id: 'folder', title: 'assets', kind: 'folder', parentPageId: null } as KnowledgePageRecord
const stylesheet = {
  id: 'css', title: 'report.css', kind: 'file', parentPageId: 'folder',
  latestVersion: { id: 'css-version', attachmentId: 'css-attachment' },
} as KnowledgePageRecord
const image = {
  id: 'image', title: 'logo.svg', kind: 'file', parentPageId: null,
  latestVersion: { id: 'image-version', attachmentId: 'image-attachment' },
} as KnowledgePageRecord
const report = {
  id: 'report', title: 'report.html', kind: 'file', parentPageId: null,
  latestVersion: { id: 'html-version', attachmentId: 'html-attachment', versionNumber: 3 },
} as KnowledgePageRecord
const pages = [folder, stylesheet, image, report]
const query = new URLSearchParams(window.location.search)
const baseline = query.has('baseline')
const readOnly = query.has('readonly')
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const client = createApiClient({ baseUrl: '', token: 'fixture-token' })
const session = { token: null } as AuthSessionContextValue

const Fixture = () => {
  const [previewOpen, setPreviewOpen] = useState(false)
  const [saved, setSaved] = useState<string[]>([])
  return <main className="flex h-screen flex-col bg-[color:var(--main)] text-[color:var(--tx)]">
    <header className="flex items-center justify-between border-b border-[color:var(--sep)] px-6 py-4">
      <h1 className="text-lg font-semibold">report.html</h1>
      {!baseline ? <button className="admin-button admin-button-secondary" onClick={() => setPreviewOpen(true)} type="button">Preview HTML</button> : null}
    </header>
    <div className="min-h-0 flex-1">
      {baseline ? <pre className="m-6 max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--sep)] bg-[color:var(--sb)] p-4 font-mono text-xs leading-relaxed text-[color:var(--tx)]">{sampleHtml}</pre> : <HtmlFileViewer
        canWrite={!readOnly} downloadPath="/api/knowledge-base/pages/report/versions/html-version/download"
        onClosePreview={() => setPreviewOpen(false)}
        onSave={async (html) => {
          setSaved((versions) => [...versions, html])
          return { id: `saved-version-${saved.length + 1}`, versionNumber: saved.length + 4 }
        }}
        page={report} pages={pages} previewOpen={previewOpen} token="fixture-token"
      />}
    </div>
    <output className="sr-only" data-saves={saved.length} data-testid="saved-html">{saved.at(-1) ?? ''}</output>
  </main>
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}><Fixture /></ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>
  </BrowserRouter>,
)
