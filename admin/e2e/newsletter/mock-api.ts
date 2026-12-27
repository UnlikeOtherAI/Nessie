import {
  CommsContactListDeleteInputSchema,
  NEWSLETTER_LIMITS,
  NewsletterConsentUpdateSchema,
  NewsletterListAgentUpdateSchema,
  NewsletterPublicUnsubscribeRequestSchema,
  NewsletterSettingsUpdateSchema,
  NewsletterSubscriberAlertPreferenceUpdateSchema,
  NewsletterTemplateCreateSchema,
} from '@nessie/schemas'

import { campaignRoutes } from './mock-campaign-routes'
import { AGENTS, DOCUMENTS, NOW_ISO, PICTURES, PICTURE_ART } from './mock-data'
import { Refusal, created, deleted, json, parse, problem, route, type MockRoute } from './mock-http'
import { contactRoutes } from './mock-contact-routes'
import { CONTACT_LISTS, createContactState } from './mock-contact-state'
import { signupRoutes } from './mock-signup-routes'
import { createSignupState } from './mock-signup-state'
import { RECORD_ID, createState, nextId, type MockState, type Scenario } from './mock-state'

/**
 * The fixture's API: `fetch` answered in the browser, in the contract's own
 * words (docs/standards/newsletter.md, `@nessie/schemas` `newsletter.ts`),
 * so the screens run on exactly what the server will send them. A request the
 * contract would not accept, and a newsletter route the mock does not know,
 * are page errors: the suite fails on what the real API would refuse.
 */

const ROOT = '/api/v1/comms/newsletter'

/** The Documents folders the pictures-folder picker can reach, by space. */
const FOLDERS = [
  { name: 'Newsletter pictures', pageId: DOCUMENTS.folder, path: 'Marketing', spaceId: DOCUMENTS.space },
  { name: 'Brand', pageId: DOCUMENTS.brandFolder, path: 'Marketing', spaceId: DOCUMENTS.space },
  { name: 'Product photos', pageId: DOCUMENTS.photosFolder, path: 'Shop', spaceId: DOCUMENTS.otherSpace },
]
const SPACES = [{ id: DOCUMENTS.space, name: 'Marketing' }, { id: DOCUMENTS.otherSpace, name: 'Shop' }]
const FILES = [{ id: PICTURES.beans, title: 'beans.png' }, { id: PICTURES.cafe, title: 'cafe.png' }]

/** A Documents page as its routes answer one; only what the picker and the builder read is meaningful. */
const page = (fields: { id: string; kind: 'file' | 'folder'; parentPageId: string | null; spaceId: string; title: string }) => ({
  createdAt: '2026-10-01T09:00:00.000Z', labels: [], latestVersion: fields.kind === 'file' ? { id: `v-${fields.id}` } : null,
  metadata: null, mime: fields.kind === 'file' ? 'image/png' : null, policyChainTrace: [], position: 0,
  publishedVersion: null, publishedVersionId: null, sourceRef: '', status: 'published', summary: null,
  updatedAt: '2026-10-01T09:00:00.000Z', visibilityReason: '', ...fields,
})

const settingsRoutes = (state: MockState): MockRoute[] => [
  route('GET', new RegExp(`^${ROOT}/subscriber-alerts$`), () => state.subscriberAlerts),
  route('GET', new RegExp(`^${ROOT}/subscriber-alerts/agents$`), () => ({ agents: AGENTS })),
  route('PATCH', new RegExp(`^${ROOT}/subscriber-alerts$`), ({ body }) => {
    const update = parse(NewsletterSubscriberAlertPreferenceUpdateSchema, body, 'Subscriber alerts')
    if (update.agentId && !AGENTS.some((agent) => agent.id === update.agentId)) {
      throw new Refusal(404, 'NEWSLETTER_AGENT_NOT_ALLOWED')
    }
    state.subscriberAlerts = { ...update, agentUnavailable: false, emailUnavailable: false }
    return state.subscriberAlerts
  }),
  route('GET', new RegExp(`^${ROOT}/settings$`), () => state.settings),
  route('PUT', new RegExp(`^${ROOT}/settings$`), ({ body }) => {
    const patch = parse(NewsletterSettingsUpdateSchema, body, 'Settings update')
    const { brand, challenge, picturesFolder, postalAddress, defaultAgentId } = patch
    const folder = picturesFolder
      ? FOLDERS.find((row) => row.pageId === picturesFolder.pageId && row.spaceId === picturesFolder.spaceId) : null
    if (picturesFolder && !folder) throw new Refusal(404, 'NEWSLETTER_PICTURES_FOLDER_NOT_FOUND')
    state.settings = {
      brand: brand === undefined ? state.settings.brand : { ...state.settings.brand, ...brand },
      challenge: challenge === undefined ? state.settings.challenge : challenge === null ? null : {
        provider: challenge.provider,
        secretSet: Boolean(challenge.secret)
          || (state.settings.challenge?.provider === challenge.provider && state.settings.challenge.secretSet),
        siteKey: challenge.siteKey,
      },
      followUp: defaultAgentId === undefined ? state.settings.followUp : { ...state.settings.followUp, defaultAgentId },
      picturesFolder: picturesFolder === undefined ? state.settings.picturesFolder : folder ?? null,
      postalAddress: postalAddress ?? state.settings.postalAddress,
    }
    return state.settings
  }),
  route('PUT', new RegExp(`^${ROOT}/settings/list-agents/([^/]+)$`), ({ body, params }) => {
    const { agentId } = parse(NewsletterListAgentUpdateSchema, body, 'List agent')
    const listId = params[0] ?? ''
    if (!state.lists.some((list) => list.id === listId)) throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
    const byList = { ...state.settings.followUp.byList }
    if (agentId) byList[listId] = agentId
    else delete byList[listId]
    state.settings = { ...state.settings, followUp: { ...state.settings.followUp, byList } }
    return state.settings
  }),
  route('GET', new RegExp(`^${ROOT}/senders$`), () => ({ senders: state.senders })),
  route('GET', new RegExp(`^${ROOT}/agents$`), () => ({ agents: AGENTS })),
  route('GET', new RegExp(`^${ROOT}/templates$`), () => ({ templates: state.templates })),
  route('POST', new RegExp(`^${ROOT}/templates$`), ({ body }) => {
    const input = parse(NewsletterTemplateCreateSchema, body, 'Template')
    if (state.templates.length >= NEWSLETTER_LIMITS.templatesPerTeam) throw new Refusal(409, 'NEWSLETTER_TEMPLATE_LIMIT')
    const template = { content: input.content, createdAt: NOW_ISO, id: nextId(state, '7'), name: input.name }
    state.templates = [...state.templates, template]
    return created(template)
  }),
  route('DELETE', new RegExp(`^${ROOT}/templates/([^/]+)$`), ({ body, params }) => {
    parse(CommsContactListDeleteInputSchema, body, 'Template delete')
    if (!state.templates.some((row) => row.id === params[0])) throw new Refusal(404, 'NEWSLETTER_TEMPLATE_NOT_FOUND')
    state.templates = state.templates.filter((row) => row.id !== params[0])
    return deleted()
  }),
  route('GET', new RegExp(`^${ROOT}/records/([^/]+)$`), ({ params }) =>
    (decodeURIComponent(params[0] ?? '') === RECORD_ID ? state.standing : { recent: [], skipped: [] })),
  route('PUT', new RegExp(`^${ROOT}/records/([^/]+)/consent$`), ({ body, params }) => {
    const input = parse(NewsletterConsentUpdateSchema, body, 'Consent update')
    if (decodeURIComponent(params[0] ?? '') !== RECORD_ID) throw new Refusal(404, 'NOT_FOUND')
    state.standing = { ...state.standing, consent: { at: NOW_ISO, source: 'manual', state: input.state } }
    return state.standing
  }),
  route('DELETE', new RegExp(`^${ROOT}/suppressions/([^/]+)$`), ({ body, params }) => {
    parse(CommsContactListDeleteInputSchema, body, 'Suppression delete')
    if (!state.standing.skipped.some((row) => row.id === params[0])) throw new Refusal(404, 'NOT_FOUND')
    state.standing = { ...state.standing, skipped: state.standing.skipped.filter((row) => row.id !== params[0]) }
    return deleted()
  }),
  route('GET', /^\/api\/v1\/comms\/contact-lists$/, () => ({ lists: state.lists })),
]

/** The addresses a sent email names: no session, only a token that verifies or does not. */
const publicRoutes = (state: MockState): MockRoute[] => {
  const standing = (token: string | undefined) => {
    const found = state.subscriptions.get(decodeURIComponent(token ?? ''))
    if (!found) throw new Refusal(404, 'NEWSLETTER_UNSUBSCRIBE_LINK_INVALID')
    return found
  }
  return [
    route('GET', /^\/api\/newsletter\/unsubscribe\/([^/]+)$/, ({ params }) => standing(params[0])),
    route('POST', /^\/api\/newsletter\/unsubscribe\/([^/]+)$/, ({ body, params }) => {
      const input = parse(NewsletterPublicUnsubscribeRequestSchema, body, 'Unsubscribe')
      const next = { ...standing(params[0]), scope: input.scope }
      state.subscriptions.set(decodeURIComponent(params[0] ?? ''), next)
      return next
    }),
    route('POST', /^\/api\/newsletter\/unsubscribe\/([^/]+)\/resubscribe$/, ({ params }) => {
      const next = { ...standing(params[0]), scope: null }
      state.subscriptions.set(decodeURIComponent(params[0] ?? ''), next)
      return next
    }),
  ]
}

/** Documents, as far as the newsletter reads it: the spaces, a space's folders and files, and a picture's bytes. */
const documentsRoutes = (): MockRoute[] => [
  route('GET', /^\/api\/v1\/knowledge\/spaces$/, () => new Response(JSON.stringify({
    data: SPACES, meta: { hasMore: false, nextCursor: null, prevCursor: null, total: SPACES.length },
  }), { headers: { 'content-type': 'application/json' } })),
  route('GET', /^\/api\/v1\/knowledge\/spaces\/([^/]+)\/pages$/, ({ params }) => [
    ...FOLDERS.filter((folder) => folder.spaceId === params[0]).map((folder) => page({
      id: folder.pageId, kind: 'folder', parentPageId: null, spaceId: folder.spaceId, title: folder.name,
    })),
    ...(params[0] === DOCUMENTS.space ? FILES.map((file) => page({
      ...file, kind: 'file', parentPageId: DOCUMENTS.folder, spaceId: DOCUMENTS.space,
    })) : []),
  ]),
  route('GET', /^\/api\/v1\/knowledge\/pages\/([^/]+)\/versions\/[^/]+\/download$/, ({ params }) => {
    const art = PICTURE_ART[params[0] ?? '']
    if (!art) throw new Refusal(404, 'NOT_FOUND')
    return new Response(new Blob([art], { type: 'image/svg+xml' }))
  }),
]

const never = new Promise<Response>(() => undefined)

/** Replaces `fetch` for `/api/…` with the mocked API over one state; everything else goes to the network. */
export const installNewsletterApi = (scenario: ReadonlySet<Scenario>): void => {
  const state = createState(scenario)
  const signups = createSignupState(scenario)
  const contacts = createContactState(scenario)
  // A contact form's own lists stand beside the team's others; only they are consent-required.
  state.lists = [...state.lists, ...CONTACT_LISTS]
  const routes = [
    ...campaignRoutes(state, scenario), ...settingsRoutes(state), ...publicRoutes(state), ...documentsRoutes(),
    ...signupRoutes(signups, state), ...contactRoutes(contacts, state),
  ]
  const network = window.fetch.bind(window)
  // Let a linked New campaign dialog open before the list, then answer as the name is typed.
  const campaignsReady = scenario.has('late-campaigns')
    ? new Promise<void>((resolve) => window.addEventListener('input', () => resolve(), { once: true })) : null
  let holdSetup = scenario.has('saving-design') || scenario.has('refuse-setup')
  let holdContent = scenario.has('saving-content')
  let holdPeople = scenario.has('late-people')
  let refuseLists = scenario.has('retry-lists')
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href)
    if (!url.pathname.startsWith('/api/')) return network(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const ours = url.pathname.startsWith(ROOT) || url.pathname.startsWith('/api/newsletter/')
      || url.pathname.startsWith('/api/v1/comms/contact-forms') || url.pathname.startsWith('/api/contact/')
    // A screen that is still waiting: every read of the section hangs, so its loading state can be pictured.
    if (scenario.has('loading') && (ours || url.pathname.startsWith('/api/v1/comms/'))) return never
    if (campaignsReady && method === 'GET' && url.pathname === `${ROOT}/campaigns`) await campaignsReady
    if (holdPeople && method === 'GET' && ours && /\/(recipients|signups|submissions)$/.test(url.pathname)
      && (url.searchParams.get('q') || (url.searchParams.get('filter') ?? 'all') !== 'all')) {
      holdPeople = false
      document.documentElement.dataset.loadingPeople = 'true'
      await new Promise<void>(resolve => window.addEventListener('newsletter:show-people', () => resolve(), { once: true }))
      delete document.documentElement.dataset.loadingPeople
    }
    // A name can be typed while contact lists load. Refuse that read once, then let Retry succeed.
    if (refuseLists && method === 'GET' && url.pathname === '/api/v1/comms/contact-lists') {
      refuseLists = false
      await new Promise<void>(resolve => window.addEventListener('input', () => resolve(), { once: true }))
      return json({ code: 'UNAVAILABLE', message: 'Contact lists unavailable.' }, 503)
    }
    if (holdSetup && method === 'PATCH' && url.pathname.startsWith(`${ROOT}/campaigns/`)) {
      holdSetup = false
      document.documentElement.dataset.savingDesign = 'true'
      await new Promise<void>((resolve) => window.addEventListener('newsletter:save-design', () => resolve(), { once: true }))
      delete document.documentElement.dataset.savingDesign
      if (scenario.has('refuse-setup')) return json({ code: 'INTERNAL_ERROR', message: 'Setup save refused.' }, 500)
    }
    if (holdContent && method === 'PUT' && url.pathname.startsWith(`${ROOT}/campaigns/`) && url.pathname.endsWith('/content')) {
      holdContent = false
      document.documentElement.dataset.savingContent = 'true'
      await new Promise<void>((resolve) => window.addEventListener('newsletter:refuse-content', () => resolve(), { once: true }))
      delete document.documentElement.dataset.savingContent
      if (!scenario.has('conflict')) return json({ code: 'INTERNAL_ERROR', message: 'Content save refused.' }, 500)
    }
    if (scenario.has('failing') && ours && method === 'GET') {
      return json({ code: 'INTERNAL_ERROR', message: 'The fixture was asked to fail.' }, 500)
    }
    const found = routes.find((entry) => entry.method === method && entry.pattern.test(url.pathname))
    if (!found) {
      if (ours) problem(`no route for ${method} ${url.pathname}`)
      return json({ code: 'NOT_FOUND', message: `The fixture has no ${method} ${url.pathname}.` }, 404)
    }
    try {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      const params = found.pattern.exec(url.pathname)?.slice(1) ?? []
      const answer = found.handle({ body, params, query: url.searchParams })
      return answer instanceof Response ? answer : json(answer)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return json({ code: error.code, details: error.details, message: `Refused: ${error.code}.` }, error.status)
    }
  }
}
