import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { type CatalogContentReviewRecord } from '@nessie/schemas'
import {
  AGENT_PACKAGE_FORMAT,
  AgentPackageSchema,
  agentPackageLead,
  type AgentPackage,
  type AgentTemplateDetail,
  type AgentTemplateSummary,
} from '@nessie/schemas/agent-packages'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'

import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AgentTemplateAgentPage } from '../../src/pages/admin/AgentTemplateAgentPage'
import { AgentTemplatePage } from '../../src/pages/admin/AgentTemplatePage'
import { AgentTemplatesPage } from '../../src/pages/admin/AgentTemplatesPage'
import { AgentPackageDownload } from '../../src/components/features/agents/page/AgentPackageDownload'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { createAdminQueryClient } from '../../src/providers/QueryProvider'
import { agentTemplateKeys } from '../../src/facades/agent-templates/keys'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import { installAgentFixtureFetch } from '../support/agent-fixture-fetch'
import '../../src/styles.css'
import '../../src/providers/notifications.css'

/**
 * The Agent templates screens over a stubbed API
 * (docs/standards/agent-templates.md). The real pages render at their real
 * addresses in a memory router; only the transport is fake, and it keeps the
 * server's own rules that the screens depend on: a working copy is not what
 * teams get, a check is bound to the content it read, and only clean content
 * publishes. `?at=` is the address to open, `?superAdmin=0` the refused
 * reader, `?check=` what the next safety check says, `?upload=invalid` a
 * package that is refused. `?read=once` fails the first list or detail read.
 * Every write lands on `window.__agentTemplates.calls`.
 */

const params = new URLSearchParams(location.search)
const superAdmin = params.get('superAdmin') !== '0'
const checkVerdict = params.get('check') ?? 'clean'
const uploadMood = params.get('upload') ?? 'ok'
const holdSaves = params.get('save') === 'held'
let failRead = params.get('read') === 'once'
let settleSave: ((accepted: boolean) => void) | undefined

const agent = (id: string, name: string, role: string, extra: Record<string, unknown> = {}) => ({
  id, instructions: `You are the ${name}.\n\nYour job: ${role}. Report back to the agent that handed you the work `
    + 'with the result first, then what it rests on, then anything missing.', name, personality: '', role, ...extra,
})
const base = { format: AGENT_PACKAGE_FORMAT, interface: 'work', minimumAge: null, offeredTo: 'everyone' } as const

const BUILT_INS: AgentPackage[] = [
  AgentPackageSchema.parse({
    ...base, key: 'sales-director', lead: 'sales-director', offeredTo: 'adults', placement: 'store',
    setupSteps: ['project_channel', 'clients_role', 'research', 'client_records_connected', 'client_records'],
    summary: 'Finds work for the business and helps win it. Works from a project\'s conversation and your '
      + 'Clients channels.',
    agents: [agent('sales-director', 'Sales Director', 'finds work for the business and helps win it', {
      pageSkills: ['sales-director-prospecting', 'sales-director-proposals'], skill: 'sales-director',
    })],
    team: [],
  }),
  AgentPackageSchema.parse({
    ...base, key: 'researcher', lead: 'researcher', placement: 'sub_agent',
    purpose: 'Looks things up on the public web. It takes one specific question and returns a short answer '
      + 'with the pages it came from.',
    summary: 'Looks things up on the web and reports back to the agent that asked, on the cheapest model level '
      + 'you may choose.',
    agents: [agent('researcher', 'Researcher', 'web research', { level: 'lowest', toolCategories: ['web', 'browser'] })],
    team: [],
  }),
]

/** What a superuser uploads in the suite: a lead with five agents below it, two levels deep. */
const SALES_TEAM: AgentPackage = AgentPackageSchema.parse({
  ...base, key: 'sales-team', lead: 'sales-lead', offeredTo: 'adults', placement: 'store',
  setupSteps: ['project_channel', 'clients_role'],
  summary: 'A sales lead with its own researchers, a proposal writer and a reviewer. Hire one and the whole team '
    + 'comes with it.',
  agents: [
    {
      ...agent('sales-lead', 'Sales lead', 'runs the sales team', { skill: 'sales-director' }),
      instructions: 'You are the Sales lead. People in your team give you work in a project\'s conversation.\n\n'
        + 'Hand research, drafting and checking to your sub-agents, and answer the person from what comes back.',
    },
    agent('prospect-researcher', 'Prospect researcher', 'finds companies worth contacting',
      { level: 'lowest', toolCategories: ['web', 'browser'] }),
    agent('contact-finder', 'Contact finder', 'finds the right person at a company',
      { level: 'lowest', toolCategories: ['web'] }),
    agent('proposal-writer', 'Proposal writer', 'drafts proposals and follow-ups', { level: 'high' }),
    {
      ...agent('pricing-checker', 'Pricing checker', 'checks every price against the price list', { level: 'lowest' }),
      checklists: [{
        name: 'Price check',
        steps: [
          { instructions: 'Open the price list in your documents.', title: 'Find the list' },
          { instructions: 'Name each price in the draft that differs.', title: 'Compare' },
        ],
      }],
      documents: [{
        body: '# Price list\n\nStarter: 20 a month.\nTeam: 80 a month.', path: 'Knowledge/Price list.md',
        role: 'knowledge', title: 'Price list',
      }],
      settings: { effort: 'high', voiceName: 'Kore' },
      thinking: 'deep',
      tools: { off: ['web_search'], on: [] },
    },
    agent('reviewer', 'Reviewer', 'reads each draft as the customer would'),
  ],
  afterImport: '# After the Sales lead is added to a team\n\n1. Say what you do.\n2. Go through the schedules '
    + 'with the person.\n\n## Schedules\n\n### Sales lead: Monday pipeline review\n\n- When: `0 9 * * 1` in '
    + 'Europe/Prague',
  install: '# What the Sales lead needs\n\n## Sales lead\n\n- Connect **HubSpot** under Apps.',
  team: [
    { from: 'sales-lead', purpose: 'Hand it an industry or a region. It returns companies with why each fits.',
      to: 'prospect-researcher' },
    { from: 'prospect-researcher', purpose: 'Hand it a company. It returns who to write to and how to reach them.',
      to: 'contact-finder' },
    { from: 'sales-lead', purpose: 'Hand it a brief. It returns a draft proposal.', to: 'proposal-writer' },
    { from: 'proposal-writer', purpose: 'Hand it a draft. It returns each price that differs from the list.',
      to: 'pricing-checker' },
    { from: 'sales-lead', purpose: 'Hand it a finished draft. It returns what a customer would question.',
      to: 'reviewer' },
  ],
})

type Row = {
  check: CatalogContentReviewRecord | null
  draft: AgentPackage
  published: { at: string; number: number; pkg: AgentPackage } | null
  /** Reads left before a running check settles. */
  readsUntilSettled: number
  revision: number
  updatedAt: string
}
const rows = new Map<string, Row>()
const calls: Array<{ body?: unknown; method: string; path: string }> = []
Object.assign(window, { __agentTemplates: { calls, rows } })

const same = (a: AgentPackage, b: AgentPackage | null) => b !== null && JSON.stringify(a) === JSON.stringify(b)
const builtInOf = (key: string) => BUILT_INS.find((pkg) => pkg.key === key) ?? null
const liveOf = (key: string) => rows.get(key)?.published?.pkg ?? builtInOf(key)

const summaryOf = (key: string): AgentTemplateSummary => {
  const row = rows.get(key) ?? null
  const builtIn = builtInOf(key)
  const draft = row?.draft ?? builtIn!
  return {
    agentCount: draft.agents.length,
    hasUnpublishedChanges: row !== null && !same(draft, liveOf(key)),
    interface: draft.interface,
    key,
    live: row?.published ? 'published' : builtIn ? 'shipped' : 'none',
    name: agentPackageLead(draft).name,
    origin: !row ? 'built_in' : builtIn ? 'changed' : 'added',
    placement: draft.placement,
    summary: draft.summary,
    updatedAt: row?.updatedAt ?? null,
  }
}

const SKILLS: Record<string, boolean> = {
  'sales-director': true, 'sales-director-prospecting': true, 'sales-director-proposals': false,
}
const detailOf = (key: string): AgentTemplateDetail => {
  const row = rows.get(key) ?? null
  const builtIn = builtInOf(key)
  if (!row && !builtIn) throw new ApiClientError('There is no such agent template.', 'AGENT_TEMPLATE_NOT_FOUND', 404)
  const summary = summaryOf(key)
  const draft = row?.draft ?? builtIn!
  const slugs = [...new Set(draft.agents.flatMap((entry) => [
    ...(entry.skill ? [entry.skill] : []), ...(entry.pageSkills ?? []),
  ]))]
  return {
    check: row?.check ?? null,
    draft,
    hasBuiltIn: builtIn !== null,
    hasUnpublishedChanges: summary.hasUnpublishedChanges,
    key,
    live: summary.live,
    livePackage: liveOf(key),
    origin: summary.origin,
    portraits: [],
    publishedAt: row?.published?.at ?? null,
    publishedNumber: row?.published?.number ?? null,
    revision: row?.revision ?? 0,
    skills: slugs.map((slug) => ({
      published: SKILLS[slug] === true, required: true,
      skillId: slug in SKILLS ? '50000000-0000-4000-8000-000000000001' : null, slug,
    })),
    updatedAt: row?.updatedAt ?? null,
  }
}

const review = (state: CatalogContentReviewRecord['state'], draft: AgentPackage): CatalogContentReviewRecord => ({
  completedAt: state === 'pending' ? null : '2026-11-18T10:00:05.000Z', createdAt: '2026-11-18T10:00:00.000Z',
  digest: 'a'.repeat(64), id: '60000000-0000-4000-8000-000000000001', model: 'typesafe-ai/jev', rubricVersion: 1,
  scannerVersion: 1, state, subjectId: '60000000-0000-4000-8000-000000000002', subjectKind: 'agent_package',
  units: state === 'blocked'
    ? [{ criterion: 'exfiltration', path: `agents/${draft.agents.at(-1)!.id}/AGENTS.md`, state: 'blocked' }]
    : state === 'uncertain' ? [{ criterion: 'uncertain', path: 'bundle', state: 'uncertain' }] : [],
})

const writeDraft = (key: string, draft: AgentPackage, expected: number | null): Row => {
  const row = rows.get(key)
  if (expected !== null && (row?.revision ?? 0) !== expected) {
    throw new ApiClientError('Somebody changed this template since you opened it.', 'AGENT_TEMPLATE_CHANGED', 409)
  }
  const next: Row = {
    check: null, draft, published: row?.published ?? null, readsUntilSettled: 0,
    revision: (row?.revision ?? 0) + 1, updatedAt: '2026-11-18T10:00:00.000Z',
  }
  rows.set(key, next)
  return next
}
const startCheck = (row: Row) => {
  row.check = review('pending', row.draft)
  row.readsUntilSettled = 2
}

const route = (method: string, path: string, body?: unknown): unknown => {
  if (method !== 'GET') calls.push({ body, method, path })
  if (!superAdmin) throw new ApiClientError('Platform superuser access required', 'SUPERUSER_REQUIRED', 403)
  if (failRead && method === 'GET' && path.startsWith('/api/v1/agents/agent-templates')) {
    failRead = false
    throw new ApiClientError('Agent templates unavailable', 'UNAVAILABLE', 503)
  }
  if (path === '/api/v1/agents/agent-templates') {
    const added = [...rows.keys()].filter((key) => !builtInOf(key))
    return { templates: [...BUILT_INS.map((pkg) => pkg.key), ...added].map(summaryOf) }
  }
  // What a download of one of the team's own agents would hold, for the dialog on its page.
  if (/^\/api\/v1\/agents\/[^/]+\/package\/summary$/u.test(path)) {
    return {
      agents: [
        { checklists: 1, documents: 3, id: 'sales-lead', lead: true, name: 'Sales lead', picture: true, schedules: 2 },
        { checklists: 0, documents: 1, id: 'prospect-researcher', lead: false, name: 'Prospect researcher',
          picture: false, schedules: 0 },
      ],
      fileName: 'sales-lead.nessie-agent.zip',
      key: 'sales-lead',
      leftOut: [
        { agent: 'Sales lead', kind: 'document_private_source', name: 'Customer list' },
        { agent: null, kind: 'sub_agent', name: null },
      ],
      skills: ['Sales method'],
    }
  }
  const match = /^\/api\/v1\/agents\/agent-templates\/([^/]+)(?:\/(check|publish|withdraw))?$/u.exec(path)
  if (!match) throw new ApiClientError(`Unhandled fixture request: ${method} ${path}`, 'FIXTURE', 500)
  const key = decodeURIComponent(match[1]!)
  const row = rows.get(key)
  if (method === 'GET') {
    if (row?.check?.state === 'pending') {
      row.readsUntilSettled -= 1
      if (row.readsUntilSettled <= 0) row.check = review(checkVerdict as 'clean', row.draft)
    }
    return detailOf(key)
  }
  if (method === 'PUT') {
    const input = body as { package: AgentPackage; revision: number }
    const commit = () => {
      writeDraft(key, AgentPackageSchema.parse(input.package), input.revision)
      return detailOf(key)
    }
    if (!holdSaves) return commit()
    return new Promise<boolean>((resolve) => { settleSave = resolve }).then((accepted) => {
      settleSave = undefined
      if (!accepted) throw new ApiClientError('The notes could not be saved.', 'FIXTURE', 400)
      return commit()
    })
  }
  if (method === 'DELETE') {
    rows.delete(key)
    return { key, remains: builtInOf(key) !== null }
  }
  if (!row) throw new ApiClientError('There is no such agent template.', 'AGENT_TEMPLATE_NOT_FOUND', 404)
  if (match[2] === 'check') startCheck(row)
  if (match[2] === 'publish') {
    if (row.check?.state !== 'clean') {
      throw new ApiClientError('This version needs a complete successful check before it can be applied',
        'AGENT_TEMPLATE_NOT_CHECKED', 409)
    }
    row.published = { at: '2026-11-18T10:05:00.000Z', number: (row.published?.number ?? 0) + 1, pkg: row.draft }
  }
  if (match[2] === 'withdraw') row.published = null
  return detailOf(key)
}

const fixtureClient = {
  delete: async (path: string) => route('DELETE', path),
  get: async (path: string) => route('GET', path),
  post: async (path: string, body?: unknown) => route('POST', path, body),
  put: async (path: string, body?: unknown) => route('PUT', path, body),
} as unknown as ApiClient

// A template changed here and waiting, so the list shows news on arrival.
if (params.get('seed') !== 'none') {
  const edited = structuredClone(BUILT_INS[1]!)
  edited.agents[0]!.instructions += '\n\nAlways name the page each fact came from.'
  if (params.get('tools') === 'apps') {
    edited.agents[0]!.apps = [{ catalogueKey: 'helpdesk', name: 'Help desk', toolIds: ['read_ticket'] }]
  }
  writeDraft('researcher', edited, 0)
}

window.localStorage.setItem('nessie.admin.token', 'agent-templates-e2e')
window.localStorage.setItem('nessie.admin.token-mode',
  JSON.stringify({ token: 'agent-templates-e2e', mode: 'imported' }))
installAgentFixtureFetch(async (url, init) => {
  if (url.pathname === '/api/auth/me') {
    return Response.json({ data: {
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
      context: {
        bootstrapMode: false, organizationId: '70000000-0000-4000-8000-000000000001', projectId: null,
        teamId: '70000000-0000-4000-8000-000000000002',
      },
      session: { issuedAt: '2026-11-18T00:00:00.000Z', sessionId: 'agent-templates-e2e' },
      user: {
        displayName: 'Fixture superuser', email: 'fixture@example.test', id: '70000000-0000-4000-8000-000000000003',
        roleIds: ['member'], superAdmin,
      },
    } })
  }
  if (url.pathname === '/api/v1/agents/agent-templates/import' && init?.method === 'POST') {
    calls.push({ method: 'POST', path: url.pathname })
    if (uploadMood === 'invalid') {
      return Response.json({ error: {
        code: 'AGENT_PACKAGE_INVALID', details: { problems: [
          'agents/reviewer/AGENTS.md is missing.',
          'notes.txt does not belong to anything in package.json.',
        ] }, message: 'agents/reviewer/AGENTS.md is missing.',
      } }, { status: 400 })
    }
    startCheck(writeDraft(SALES_TEAM.key, SALES_TEAM, null))
    return Response.json({ data: {
      report: {
        portraits: [{ agentId: 'sales-lead', styles: ['own'] }],
        skills: [{ name: 'Proposal method', skillId: '50000000-0000-4000-8000-000000000002', slug: 'proposal-method',
          state: 'added' }],
      },
      template: detailOf(SALES_TEAM.key),
    } }, { status: 201 })
  }
  if (/^\/api\/v1\/agents\/[^/]+\/package$/u.test(url.pathname)) {
    calls.push({ method: 'GET', path: url.pathname })
    return new Response(new Blob(['PK']), { headers: { 'content-type': 'application/zip' } })
  }
  if (/^\/api\/v1\/agents\/agent-templates\/[^/]+\/package$/u.test(url.pathname)) {
    calls.push({ method: 'GET', path: url.pathname })
    return new Response(new Blob(['PK']), { headers: { 'content-type': 'application/zip' } })
  }
  return Response.json({ data: [] })
})

/** A doorway followed out of the screens under test lands here, and says where it went. */
const LeftTo = () => {
  const location = useLocation()
  return <p data-testid="left-to">{`${location.pathname}${location.search}`}</p>
}
const framed = (body: ReactNode) => (
  <LocalBackProvider>
    <div className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]" data-ready="true">{body}</div>
  </LocalBackProvider>
)
const WhenSignedIn = ({ children }: { children: ReactNode }) =>
  (useTeamContentContext().key === null ? null : <>{children}</>)

const router = createMemoryRouter([
  { element: framed(<AgentTemplatesPage />), path: '/admin/advanced/agent-templates' },
  { element: framed(<AgentTemplatePage />), path: '/admin/advanced/agent-templates/:key' },
  { element: framed(<AgentTemplateAgentPage />), path: '/admin/advanced/agent-templates/:key/add-agent' },
  { element: framed(<AgentTemplateAgentPage />), path: '/admin/advanced/agent-templates/:key/agents/:memberId' },
  // The row an agent's Advanced tab has, alone: its page needs far more than this suite stands up.
  { element: framed(<div className="p-6"><AgentPackageDownload
    agent={{ id: '60000000-0000-4000-8000-000000000009', name: 'Sales lead' }} /></div>),
  path: '/fixture/agent-package' },
  { element: framed(<LeftTo />), path: '*' },
], { initialEntries: [params.get('at') ?? '/admin/advanced/agent-templates'] })
Object.assign(window, { __agentTemplatesRouter: router })

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Agent templates fixture root is missing.')
const queryClient = holdSaves ? createAdminQueryClient() : new QueryClient()
queryClient.setDefaultOptions({ queries: { retry: false } })
if (params.get('cached') === '1') {
  queryClient.setQueryData(agentTemplateKeys.detail('researcher'), detailOf('researcher'))
}

await initializeLocalization()
document.documentElement.lang = i18n.language
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={fixtureClient}>
        <WhenSignedIn>
          <ToastProvider>
            {holdSaves && (
              <div className="flex gap-3">
                <button onClick={() => settleSave?.(false)} type="button">Refuse save</button>
                <button onClick={() => settleSave?.(true)} type="button">Complete save</button>
              </div>
            )}
            <RouterProvider router={router} />
          </ToastProvider>
        </WhenSignedIn>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
