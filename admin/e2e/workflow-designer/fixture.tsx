import { ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { activateTeamContent } from '../../src/lib/team-content-context'
import { clearWorkflowDraft } from '../../src/lib/workflow-designer/draft-storage'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { WorkflowTemplatePreviewCanvas } from '../../src/components/features/workflows/WorkflowTemplatePreviewCanvas'
import { WorkflowDesignerPage } from '../../src/pages/WorkflowDesignerPage'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { savedTemplate, TEMPLATE_IDS } from './fixture-data'
import { client, me } from './fixture-server'
import { loadEnglishCatalogues } from '../support/english-catalogues'
import '../../src/styles.css'
import { installCanvasBridge } from '../site-agent-canvases/bridge'

/**
 * The workflow designer in the real page over a stubbed API
 * (docs/standards/workflow-designer.md).
 *
 * `?scenario=` picks the workflow: `empty` (a new workflow, nothing on the
 * canvas), `saved` (a five-step chain about 1,400 px wide, so a laptop
 * window cuts the last step off), `wide` (nine steps across 2,600 px and two
 * rows — only panning or zooming out shows all of it) and `legacy` (a
 * sequence an agent wrote with no canvas positions, laid out by the
designer), and `preview` draws the same saved workflow the way a
 * conversation shows it — the compact card and the opened diagram.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'empty'

const session = {
  me, token: 'isolated-workflow-designer', sessionState: 'authenticated',
  sessionMode: 'renewable', startupSettled: true, refreshAccessToken: async () => null,
} as AuthSessionContextValue
activateTeamContent({
  apiOrigin: location.origin, organizationId: me.context.organizationId, teamId: me.context.teamId, userId: me.user.id,
})
if (scenario === 'empty' && !params.has('resume')) clearWorkflowDraft()
installCanvasBridge()

const framed = (body: ReactNode) => (
  <LocalBackProvider>
    <ToastProvider>
      <div className="h-screen" data-ready="true" style={{ background: 'var(--main)', color: 'var(--tx)' }}>{body}</div>
    </ToastProvider>
  </LocalBackProvider>
)

const templateId = scenario === 'preview' ? undefined : scenario in TEMPLATE_IDS ? TEMPLATE_IDS[scenario as keyof typeof TEMPLATE_IDS] : undefined
const entry = scenario === 'preview'
  ? '/preview'
  : templateId
    ? `/admin/automations/workflows/designer/${templateId}`
    : '/admin/automations/workflows/designer' + (scenario === 'v2-run' ? '?schema=2&run=61000000-0000-4000-8000-00000000000c'
      : scenario === 'v2-ticket' || scenario === 'v2-member' ? '?schema=2&view=ticket&ticket=61000000-0000-4000-8000-000000000001'
      : scenario === 'v2' ? '?schema=2' : '')

const router = createMemoryRouter([
  { element: framed(<WorkflowDesignerPage />), path: '/admin/automations/workflows/designer' },
  { element: framed(<WorkflowDesignerPage />), path: '/admin/automations/workflows/designer/:workflowTemplateId' },
  {
    element: framed(
      <div className="grid gap-6 p-6" data-testid="workflow-preview-scenario">
        <div className="w-[480px] rounded-[var(--radius-md)] border border-[var(--line)] p-2">
          <WorkflowTemplatePreviewCanvas compact template={savedTemplate} />
        </div>
        <WorkflowTemplatePreviewCanvas template={savedTemplate} />
      </div>,
    ),
    path: '/preview',
  },
  // A doorway followed out of the screen under test lands here, and says where it went.
  { element: framed(<p data-testid="left-to">left</p>), path: '*' },
], { initialEntries: [entry] })
Object.assign(window, { __workflowDesignerRouter: router })

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await loadEnglishCatalogues()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <AgentIdentityProvider>
          <RouterProvider router={router} />
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
