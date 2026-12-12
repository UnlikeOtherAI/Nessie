import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import {
  NewsletterSettingsSchema, NewsletterSettingsUpdateSchema, type MeResponse, type NewsletterCampaignSummary,
  type NewsletterSettings, type NewsletterSignupFormStyle,
} from '@nessie/schemas'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { Dialog } from '../../src/components/shared/Dialog'
import { useNewsletterSettings } from '../../src/facades/comms-newsletter/hooks'
import { BrandSettings } from '../../src/components/features/comms/newsletter/designs/BrandSettings'
import { DesignStore } from '../../src/components/features/comms/newsletter/designs/DesignStore'
import type { ChosenDesign } from '../../src/components/features/comms/newsletter/designs/DesignStorePane'
import { BLANK, StartingPoints } from '../../src/components/features/comms/newsletter/StartingPoints'
import { useNewsletterLayouts } from '../../src/components/features/comms/newsletter/email/layouts'
import { PublicFormLookGroup } from '../../src/components/features/comms/public-forms/PublicFormGroups'

await initializeLocalization()
const identity = { apiOrigin: location.origin, userId: '78000000-0000-4000-8000-000000000061',
  organizationId: '78000000-0000-4000-8000-000000000062', teamId: '78000000-0000-4000-8000-000000000063' }
activateTeamContent(identity)
const spaceId = '78000000-0000-4000-8000-000000000064'
let settings: NewsletterSettings = NewsletterSettingsSchema.parse({
  brand: { industry: null, ownPictures: { 'hero-1': '78000000-0000-4000-8000-000000000066' },
    socialLinks: [{ network: 'instagram', url: 'https://instagram.example/practice' }] },
  challenge: null, followUp: { byList: {}, defaultAgentId: null },
  picturesFolder: { name: 'Pictures', pageId: '78000000-0000-4000-8000-000000000065', path: 'Practice › Pictures',
    spaceId },
  postalAddress: '1 Practice Street',
})
const writes: unknown[] = []
const used: Array<{ id: string; choice: ChosenDesign['choice']; subject: string }> = []
const api = {
  get: async (path: string) => {
    if (path === '/api/v1/comms/newsletter/settings') return structuredClone(settings)
    if (path === `/api/v1/knowledge/spaces/${spaceId}/page-summaries`) return []
    throw new Error(`Unexpected newsletter designs fixture read: ${path}`)
  },
  put: async (path: string, body: unknown) => {
    if (path !== '/api/v1/comms/newsletter/settings') throw new Error(`Unexpected newsletter designs fixture write: ${path}`)
    const patch = NewsletterSettingsUpdateSchema.parse(body)
    writes.push(patch)
    settings = NewsletterSettingsSchema.parse({ ...settings, brand: { ...settings.brand, ...patch.brand } })
    return structuredClone(settings)
  },
} as unknown as ApiClient
const session = { token: 'newsletter-designs-session', sessionState: 'authenticated', readCurrentAccountSlot: () => null,
  me: { context: { organizationId: identity.organizationId, projectId: identity.teamId, teamId: identity.teamId },
    user: { id: identity.userId, roleIds: ['owner'], superAdmin: false, preferences: {} },
    auth: { providerType: 'local' },
    memberships: [{ organizationId: identity.organizationId, organizationName: 'Practice', projects: [{
      projectId: identity.teamId, projectName: 'Practice', teams: [{ teamId: identity.teamId, teamName: 'Practice team' }],
    }] }] } as unknown as MeResponse,
} as AuthSessionContextValue

let epoch = crypto.randomUUID()
const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
  showHelp: () => false, back: () => undefined, onCapabilitiesChanged: () => { epoch = crypto.randomUUID() } })
type View = 'store' | 'brand' | 'choices'
let show: (view: View) => void = () => undefined
// The card choices a generic page tool presses: New campaign's starting points and a form's look.
const choices = { chosen: BLANK, pastId: '', look: 'classic' as NewsletterSignupFormStyle }
const pastCampaigns = ['Spring news', 'Summer news'].map((name, index) => ({
  id: `78000000-0000-4000-8000-00000000007${index}`, name,
})) as unknown as NewsletterCampaignSummary[]
Object.assign(window, { __newsletterDesignsFixture: {
  inspect: () => tools.inspect(), execute: (input: unknown) => tools.execute('page_tool_execute', input),
  act: (name: string, args: Record<string, unknown>) =>
    tools.execute(name as Parameters<typeof tools.execute>[0], args),
  choices: () => ({ ...choices }),
  writes: () => structuredClone(writes), used: () => structuredClone(used), settings: () => structuredClone(settings),
  show: (view: View) => show(view),
} })

const Choices = () => {
  const layouts = useNewsletterLayouts()
  const [chosen, setChosen] = useState(BLANK)
  const [pastId, setPastId] = useState(pastCampaigns[0]!.id)
  const [look, setLook] = useState<NewsletterSignupFormStyle>('classic')
  useEffect(() => { Object.assign(choices, { chosen, pastId, look }) })
  return <div className="grid max-w-3xl gap-6">
    <StartingPoints chosen={chosen} design={null} layouts={layouts} onBrowse={() => undefined} onChoose={setChosen}
      onPastId={setPastId} past={null} pastCampaigns={pastCampaigns} pastId={pastId}
      templates={{ failed: false, onRetry: () => undefined, saved: [] }} />
    <PublicFormLookGroup onSave={async (style) => setLook(style)} style={look} />
  </div>
}

const Brand = () => {
  const stored = useNewsletterSettings().data
  return stored ? <BrandSettings brand={stored.brand} picturesFolder={stored.picturesFolder} /> : null
}

const Fixture = () => {
  const [view, setView] = useState<View>('store')
  useEffect(() => { show = setView }, [])
  useEffect(() => () => tools.dispose(), [])
  return <main className="min-h-dvh bg-[var(--main)] p-3 text-[color:var(--tx)]">
    <h1 className="mb-3 font-semibold">Newsletter designs practice</h1>
    {used.length ? <p data-testid="used-design">{used.map((entry) => entry.id).join(', ')}</p> : null}
    {view === 'choices' ? <Choices /> : view === 'brand' ? <Brand /> : (
      <Dialog description="Practice store" onClose={() => setView('brand')} open size="full" title="Designs">
        <DesignStore onLeave={() => setView('brand')} onUse={(chosen) => {
          used.push({ choice: chosen.choice, id: chosen.design.id, subject: chosen.email.subject })
          setView('brand')
        }} />
      </Dialog>
    )}
  </main>
}

const router = createBrowserRouter([{ path: '*', element: <Fixture /> }])
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={session}><ApiClientProvider client={api}>
      <LocalBackProvider><ToastProvider><RouterProvider router={router} /></ToastProvider></LocalBackProvider>
    </ApiClientProvider></AuthSessionContext.Provider>
  </QueryClientProvider>,
)
