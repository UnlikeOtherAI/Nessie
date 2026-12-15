import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { Puck } from '@puckeditor/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import {
  emptyNewsletterDocument, newNewsletterBlock, NewsletterContentWriteSchema, type NewsletterEmailDocument,
} from '@nessie/schemas'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { NewsletterEditor } from '../../src/components/features/comms/newsletter/builder/NewsletterEditor'
import { BuilderCanvasProvider } from '../../src/components/features/comms/newsletter/builder/builder-config'
import { useBuilderSave } from '../../src/components/features/comms/newsletter/builder/useBuilderSave'
import { useBuilderWords } from '../../src/components/features/comms/newsletter/builder/useBuilderWords'
import { canvasRenderContext } from '../../src/components/features/comms/newsletter/builder/canvas-render'

await initializeLocalization()
const identity = { apiOrigin: location.origin, userId: '78000000-0000-4000-8000-000000000051',
  organizationId: '78000000-0000-4000-8000-000000000052', teamId: '78000000-0000-4000-8000-000000000053' }
activateTeamContent(identity)
const campaignId = '78000000-0000-4000-8000-000000000054'
const placeholders = { heading: 'Newsletter practice', text: 'A visible paragraph to edit.', button: 'Read more',
  answer: 'An answer', caption: 'A caption', label: 'A label', month: 'May', name: 'A name', question: 'A question?',
  role: 'A role' }
const partial = newNewsletterBlock('Text', placeholders)
if (partial.type === 'Text') partial.props.html = '<p>Partially visible paragraph.</p>'
  + Array.from({ length: 40 }, (_, index) => `<p>Line ${index + 1}.</p>`).join('')
  + '<p>PARTIAL_NEWSLETTER_SENTINEL</p>'
const initial: NewsletterEmailDocument = { ...emptyNewsletterDocument(), content: [
  newNewsletterBlock('Heading', placeholders), newNewsletterBlock('Text', placeholders),
  newNewsletterBlock('Button', placeholders), newNewsletterBlock('Divider', placeholders),
  partial,
  ...Array.from({ length: 24 }, () => newNewsletterBlock('Spacer', placeholders)),
  newNewsletterBlock('Heading', { ...placeholders, heading: 'OFFSCREEN_NEWSLETTER_SENTINEL' }),
] }
const canvasRender = canvasRenderContext({ assetOrigin: location.origin, language: 'en-GB', logoUrl: null,
  noPicture: 'Choose a picture', pictureUrl: () => null, postalAddress: '', teamName: 'Practice team' })
let content = initial
let persisted = initial
let revision = 3
let conflict = false
let writes = 0
const api = { put: async (path: string, body: unknown) => {
  if (path !== `/api/v1/comms/newsletter/campaigns/${campaignId}/content`) throw new Error('Unexpected newsletter route')
  const input = NewsletterContentWriteSchema.parse(body)
  if (conflict || input.baseRevision !== revision) {
    throw new ApiClientError('The email changed', 'NEWSLETTER_CONTENT_CONFLICT', 409)
  }
  persisted = input.content
  writes += 1
  return { contentRevision: ++revision }
} } as unknown as ApiClient
let epoch = crypto.randomUUID()
let registrations = 0
const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
  showHelp: () => false, back: () => undefined,
  onCapabilitiesChanged: () => { epoch = crypto.randomUUID(); registrations += 1 } })
Object.assign(window, { __newsletterSiteAgentFixture: {
  inspect: () => tools.inspect(), execute: (input: unknown) => tools.execute('page_tool_execute', input),
  act: (name: string, args: Record<string, unknown>) =>
    tools.execute(name as Parameters<typeof tools.execute>[0], args),
  document: () => content, persisted: () => persisted, writes: () => writes,
  registrations: () => registrations,
  conflict: () => { conflict = true },
  switchTeam: () => activateTeamContent({ ...identity, teamId: '78000000-0000-4000-8000-000000000055' }),
} })

const Fixture = () => {
  const { dictionary, words } = useBuilderWords('Practice team')
  const save = useBuilderSave(campaignId, 3)
  const [editable, setEditable] = useState(true)
  const [privatePreview, setPrivatePreview] = useState(false)
  const [current, setCurrent] = useState(0)
  useEffect(() => () => tools.dispose(), [])
  return <main className="flex h-dvh min-h-0 flex-col bg-[var(--main)] text-[color:var(--tx)]"
    data-nessie-private={privatePreview ? '' : undefined}>
    <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--sep)] p-3">
      <h1 className="mr-auto font-semibold">Newsletter practice {current + 1}</h1>
      <button className="admin-button admin-button-secondary" onClick={() => setEditable((value) => !value)}>
        {editable ? 'Make read only' : 'Allow editing'}
      </button>
      <button className="admin-button admin-button-secondary" onClick={() => setPrivatePreview((value) => !value)}>
        {privatePreview ? 'Show preview' : 'Hide preview from agent'}
      </button>
      <button className="admin-button admin-button-secondary" onClick={() => setCurrent((value) => value + 1)}>
        Another document
      </button>
      <output data-testid="newsletter-save-state">{save.state}</output>
    </header>
    <BuilderCanvasProvider value={{ empty: false, emptyHint: 'Add content', footer: words.footer,
      labels: { noPicture: 'Choose a picture' }, logoUrl: null, pictureUrl: () => null,
      postalAddress: '', render: canvasRender, teamName: 'Practice team' }}>
      <NewsletterEditor canEdit={editable && save.state !== 'conflict'} content={initial} dictionary={dictionary}
        key={current} onChange={(next) => { content = next; save.change(next) }} saveState={save.state} words={words}>
        <div className="flex h-full min-h-0 flex-1">
          <div className="min-w-0 flex-1"><Puck.Preview /></div>
          <aside className="nl-builder-fields hidden w-64 shrink-0 overflow-y-auto border-l p-4 md:block">
            <Puck.Fields />
          </aside>
        </div>
      </NewsletterEditor>
    </BuilderCanvasProvider>
  </main>
}
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
createRoot(document.getElementById('root')!).render(<ApiClientProvider client={api}>
  <QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>
</ApiClientProvider>)
