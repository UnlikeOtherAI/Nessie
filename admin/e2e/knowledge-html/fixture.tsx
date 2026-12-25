import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import { HtmlFileViewer } from '../../src/components/features/knowledge/HtmlFileViewer'
import { initializeLocalization } from '../../src/i18n/i18n'
import { ToastProvider } from '../../src/providers/ToastProvider'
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
  const [open, setOpen] = useState(true)
  const [saved, setSaved] = useState<string[]>([])
  const [seals, setSeals] = useState(0)
  const count = useRef(0)
  return <main className="flex h-screen flex-col bg-[color:var(--main)] text-[color:var(--tx)]">
    <header className="flex items-center justify-between border-b border-[color:var(--sep)] px-6 py-4">
      <h1 className="text-lg font-semibold">report.html</h1>
      {!baseline ? <div className="flex gap-2">
        <button className="admin-button admin-button-secondary" onClick={() => setPreviewOpen(true)} type="button">Preview HTML</button>
        <button className="admin-button admin-button-secondary" onClick={() => setOpen(false)} type="button">Close file</button>
      </div> : null}
    </header>
    <div className="min-h-0 flex-1">
      {baseline || !open ? <pre className="m-6 max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--sep)] bg-[color:var(--sb)] p-4 font-mono text-xs leading-relaxed text-[color:var(--tx)]">{sampleHtml}</pre> : <HtmlFileViewer
        canWrite={!readOnly} downloadPath="/api/v1/knowledge/pages/report/versions/html-version/download"
        onClosePreview={() => setPreviewOpen(false)}
        // One sitting is one version, as the server folds a person's autosaves together.
        onSave={async (html, _base, seal) => {
          count.current += 1
          setSaved((versions) => [...versions, html])
          if (seal) setSeals((sealed) => sealed + 1)
          return { id: `saved-version-${count.current}`, versionNumber: 4 }
        }}
        page={report} pages={pages} previewOpen={previewOpen} token="fixture-token"
      />}
    </div>
    <output className="sr-only" data-saves={saved.length} data-seals={seals} data-testid="saved-html">{saved.at(-1) ?? ''}</output>
  </main>
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}><ToastProvider><Fixture /></ToastProvider></ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>
  </BrowserRouter>,
)
