import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import {
  NEWSLETTER_DEFAULT_STYLE,
  type NewsletterCampaign,
  type NewsletterEmailDocument,
  type NewsletterSettings,
} from '@nessie/schemas'

import { NewsletterBuilder } from '../../src/components/features/comms/newsletter/builder/NewsletterBuilder'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

/**
 * The email builder alone, over a mocked API: one draft with every kind of
 * block, a pictures folder with two pictures, and a save that answers. Query
 * switches: `empty=1` a blank email, `designer=0|1` the designer dock,
 * `theme=<id>` a built-in theme, `conflict=1` the save answers a conflict.
 */

const params = new URLSearchParams(window.location.search)
const flag = (name: string): boolean | undefined =>
  (params.get(name) === '1' ? true : params.get(name) === '0' ? false : undefined)

const TEAM = '10000000-0000-4000-8000-000000000001'
const SPACE = '20000000-0000-4000-8000-000000000001'
const FOLDER = '20000000-0000-4000-8000-000000000002'
const BEANS = '20000000-0000-4000-8000-000000000003'
const CAFE = '20000000-0000-4000-8000-000000000004'

const content: NewsletterEmailDocument = flag('empty') ? { content: [], root: { props: { ...NEWSLETTER_DEFAULT_STYLE } } } : {
  content: [
    { props: { align: 'left', id: 'Logo-1', size: 'md' }, type: 'Logo' },
    { props: { align: 'left', id: 'Heading-1', level: 'h1', text: 'October at Acme Coffee' }, type: 'Heading' },
    {
      props: {
        html: '<p>The Ethiopian harvest is in, and it is the best we have had in years. '
          + 'Here is <a href="https://acmecoffee.example/harvest">what we are roasting this month</a>.</p>'
          + '<ul><li><p>Guji, washed: jasmine and peach</p></li><li><p>Sidamo, natural: blueberry</p></li></ul>',
        id: 'Text-1',
      },
      type: 'Text',
    },
    { props: { align: 'center', alt: 'Roasted beans', id: 'Picture-1', link: '', pictureId: BEANS, width: 'full' }, type: 'Picture' },
    {
      props: {
        id: 'Columns-1',
        layout: 'equal',
        left: [{ props: { align: 'left', id: 'Heading-2', level: 'h2', text: 'Tasting evening' }, type: 'Heading' }],
        right: [{ props: { align: 'left', id: 'Button-1', label: 'Book a seat', url: 'https://acmecoffee.example/tasting' }, type: 'Button' }],
      },
      type: 'Columns',
    },
    { props: { id: 'Divider-1' }, type: 'Divider' },
    { props: { align: 'center', id: 'Button-2', label: 'Shop the harvest', url: 'https://acmecoffee.example/shop' }, type: 'Button' },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
}

const campaign: NewsletterCampaign = {
  agentId: null, completedAt: null, content, contentRevision: 3, counts: null, createdAt: '2026-10-12T09:00:00.000Z',
  fromName: 'Acme Coffee', hasContent: content.content.length > 0, id: '30000000-0000-4000-8000-000000000001',
  listId: null, name: 'October news', paused: null, previewText: 'The Ethiopian harvest is in.', resend: null,
  scheduledFor: null, sendContext: null,
  sender: { address: 'hello@acmecoffee.example', connectionId: '40000000-0000-4000-8000-000000000001', label: 'Hello' },
  sentAt: null, status: 'draft', subject: 'The Ethiopian harvest is in', updatedAt: '2026-10-13T08:00:00.000Z',
}

const settings: NewsletterSettings = {
  followUp: { byList: {}, defaultAgentId: null },
  picturesFolder: { name: 'Newsletter pictures', pageId: FOLDER, path: 'Marketing › Newsletter pictures', spaceId: SPACE },
  postalAddress: 'Acme Coffee s.r.o.\nKarlova 12, 110 00 Praha 1',
}

const page = (id: string, title: string, version: string) => ({
  createdAt: '2026-10-01T09:00:00.000Z', id, kind: 'file', labels: [], latestVersion: { id: version }, metadata: null,
  mime: 'image/png', parentPageId: FOLDER, policyChainTrace: [], position: 0, publishedVersion: null,
  publishedVersionId: null, sourceRef: '', spaceId: SPACE, status: 'published', summary: null, title,
  updatedAt: '2026-10-01T09:00:00.000Z', visibilityReason: '',
})

/** A picture drawn here, so the fixture needs no file: two tones and its name. */
const picture = (from: string, to: string, label: string) => new Blob([
  `<svg xmlns="http://www.w3.org/2000/svg" width="1072" height="520" viewBox="0 0 1072 520">`
  + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/>`
  + `<stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="1072" height="520" fill="url(#g)"/>`
  + `<text x="40" y="470" font-family="sans-serif" font-size="34" fill="#fff" opacity=".85">${label}</text></svg>`,
], { type: 'image/svg+xml' })

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(status < 400 ? { data } : { error: data }), {
    headers: { 'content-type': 'application/json' }, status,
  })

let revision = campaign.contentRevision
const realFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href)
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  if (!url.pathname.startsWith('/api/')) return realFetch(input, init)
  const path = url.pathname
  if (path === '/api/comms/newsletter/settings') return json(settings)
  if (path === '/api/comms/newsletter/templates') return json({ templates: [] })
  if (path.endsWith('/content') && method === 'PUT') {
    if (flag('conflict')) return json({ code: 'NEWSLETTER_CONTENT_CONFLICT', message: 'The email changed.' }, 409)
    revision += 1
    ;(window as unknown as { contentWrites?: number }).contentWrites = revision - campaign.contentRevision
    return json({ contentRevision: revision })
  }
  if (path === `/api/knowledge-base/spaces/${SPACE}/pages`) {
    return json([page(BEANS, 'beans.png', 'v-beans'), page(CAFE, 'cafe.png', 'v-cafe')])
  }
  if (path.includes(`/pages/${BEANS}/versions/`)) return new Response(picture('#7c4a2d', '#2b1810', 'beans.png'))
  if (path.includes(`/pages/${CAFE}/versions/`)) return new Response(picture('#d9a441', '#8a4b1c', 'cafe.png'))
  return json({ code: 'NOT_FOUND', message: `The builder fixture has no ${method} ${path}.` }, 404)
}

const me = {
  auth: { providerType: 'local' },
  context: { organizationId: 'org', teamId: TEAM },
  memberships: [{
    organizationId: 'org', organizationName: 'Acme',
    projects: [{ projectId: 'project', projectName: 'Acme', teams: [{ teamId: TEAM, teamName: 'Acme Coffee' }] }],
  }],
}

const client = createApiClient({ baseUrl: '', token: 'newsletter-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { me, token: 'newsletter-fixture' } as never
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Newsletter builder fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}>
          <MemoryRouter>
            <LocalBackProvider>
              <div className="flex h-dvh min-h-0 flex-col bg-[color:var(--main)] text-[color:var(--tx)]">
                <NewsletterBuilder campaign={campaign} initialDesignerOpen={flag('designer')}
                  onDone={() => undefined} onReload={() => window.location.reload()} />
              </div>
            </LocalBackProvider>
          </MemoryRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
