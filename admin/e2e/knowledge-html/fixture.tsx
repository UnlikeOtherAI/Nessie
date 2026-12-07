import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import { HtmlFileViewer } from '../../src/components/features/knowledge/HtmlFileViewer'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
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
  latestVersion: { id: 'html-version', attachmentId: 'html-attachment' },
} as KnowledgePageRecord
const pages = [folder, stylesheet, image, report]
const source = '<!DOCTYPE html><html><head><title>Report</title><link rel="stylesheet" href="assets/report.css"><script>parent.document.body.dataset.injected="yes"</script></head><body><h1>Report title</h1><p>Original text</p></body></html>'
const baseline = new URLSearchParams(window.location.search).has('baseline')
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const client = createApiClient({ baseUrl: '', token: 'fixture-token' })
const session = { token: null } as AuthSessionContextValue

const Fixture = () => {
  const [previewOpen, setPreviewOpen] = useState(false)
  const [saved, setSaved] = useState('')
  return <main className="h-screen bg-[color:var(--main)] p-6 text-[color:var(--tx)]">
    <header className="mb-6 flex items-center justify-between border-b border-[color:var(--sep)] pb-4">
      <h1 className="text-lg font-semibold">report.html</h1>
      {!baseline ? <button className="admin-button admin-button-secondary" onClick={() => setPreviewOpen(true)} type="button">Preview HTML</button> : null}
    </header>
    <p className="mb-4 text-xs text-[color:var(--tx3)]">Version 1</p>
    {baseline ? <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--sep)] bg-[color:var(--sb)] p-4 font-mono text-xs leading-relaxed text-[color:var(--tx)]">{source}</pre> : <HtmlFileViewer
      canWrite downloadPath="/api/knowledge-base/pages/report/versions/html-version/download"
      onClosePreview={() => setPreviewOpen(false)}
      onSave={async (html) => setSaved(html)}
      page={report} pages={pages} previewOpen={previewOpen} token="fixture-token"
    />}
    <output className="sr-only" data-testid="saved-html">{saved}</output>
  </main>
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}><Fixture /></ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
