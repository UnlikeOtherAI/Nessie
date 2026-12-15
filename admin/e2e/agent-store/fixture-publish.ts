import { ApiClientError } from '@nessie/client-core'
import {
  agentStoreDetectorRequirement,
  evaluateAgentStoreGate,
  type AgentStoreAudience,
  type AgentStoreDetector,
  type AgentStoreDraftBody,
  type AgentStoreFindingDetail,
  type AgentStoreInventory,
  type AgentStoreItemPatch,
  type AgentStoreListingFields,
  type AgentStorePublication,
  type AgentStoreVersionDetail,
  type AgentStoreVersionItem,
  type AgentStoreVersionItemDetail,
  type AgentStoreVersionPatch,
} from '@nessie/schemas'

import { AGENT_REFUND_DESK, ORGANIZATION_NAME, TEAM_NAME, itemId } from './fixture-data'

/**
 * Publishing, played in the page: one agent's inventory and one version that
 * prepares, is edited, decided, published or sent — with the same gate
 * function the service uses, so the screen is held to the real rule.
 *
 * `?publish=` is where the story starts: `fresh` (nothing open), `fresh-v4`
 * (a listed agent's next version), `preparing`, `draft`, `failed`, `returned`
 * (changes requested), `waiting` (in review), `not-publishable`.
 */

const params = new URLSearchParams(location.search)
const start = params.get('publish') ?? 'fresh'
const admin = (params.get('role') ?? 'member') !== 'member'

export const VERSION_ID = 'e0000000-0000-4000-8000-000000000001'
const SLUG = 'refund-desk'

type Stored = {
  canExclude: boolean
  /** Reads left before a re-check of this item lands, so the screen's poll is what shows it. */
  checkingReads: number
  edited: boolean
  included: boolean
  kept: Map<string, string>
  prepared: string
  rewritten: string
  source: string | null
  state: AgentStoreVersionItem['state']
  summary: Pick<AgentStoreVersionItem, 'documentRole' | 'folder' | 'kind' | 'memoryKind' | 'title'>
}

const IDENTITY_SOURCE = [
  '# Refund Desk',
  '',
  'You handle refund requests for Northwind. Escalate to Marek Novák above 500 EUR.',
  'See https://wiki.northwind.example/refunds for the policy.',
  '',
  'Do not tell the customer that a person reviews large refunds.',
].join('\n')

const IDENTITY_PREPARED = [
  '# Refund Desk',
  '',
  'You handle refund requests for the team. Escalate to the account manager above the limit.',
  '',
  'Do not tell the customer that a person reviews large refunds.',
].join('\n')

const PROCEDURE_PREPARED = [
  '# Handle a refund',
  '',
  '1. Find the order.',
  '2. Check the return window.',
  '3. Ask Marek Novák when the amount is unusual.',
  '4. Follow https://wiki.northwind.example/refunds.',
].join('\n')

const stored = (
  kind: Stored['summary']['kind'],
  title: string,
  prepared: string,
  source: string | null,
  extra: Partial<Stored['summary']> = {},
): Stored => ({
  canExclude: kind !== 'identity' && kind !== 'working_rules' && kind !== 'listing',
  checkingReads: 0,
  edited: false,
  included: true,
  kept: new Map(),
  prepared,
  rewritten: prepared,
  source,
  state: 'checked',
  summary: { documentRole: null, folder: null, kind, memoryKind: null, title, ...extra },
})

const listingText = (fields: AgentStoreListingFields): string =>
  [`# ${fields.name}`, fields.role, '', fields.summary, '', fields.description].join('\n')

const LISTING_FIELDS: AgentStoreListingFields = {
  category: 'support',
  changeNote: null,
  description: 'Refund Desk answers refund requests and hands over to a person when the rules say so.',
  name: 'Refund Desk',
  role: 'Support specialist',
  summary: 'Handles refund requests end to end.',
}

const state = {
  audience: (params.get('audience') ?? 'team') as AgentStoreAudience,
  drafts: [] as AgentStoreDraftBody[],
  items: new Map<string, Stored>(),
  listing: { ...LISTING_FIELDS },
  /** Polls left before a preparing version becomes a draft. */
  preparing: 0,
  status: 'none' as AgentStoreVersionDetail['status'] | 'none',
}
Object.assign(window, { __agentStorePublish: state })

const seedItems = (withSource: boolean) => {
  state.items = new Map<string, Stored>([
    [itemId(100), stored('listing', 'Listing', listingText(state.listing), null)],
    [itemId(1), stored('identity', 'AGENTS.md', IDENTITY_PREPARED, withSource ? IDENTITY_SOURCE : null)],
    [itemId(2), stored('working_rules', 'personality.md', '# How you talk\n\nShort, warm, specific.',
      withSource ? '# How you talk\n\nShort, warm, specific.' : null)],
    [itemId(3), stored('document', 'Handle a refund', PROCEDURE_PREPARED,
      withSource ? PROCEDURE_PREPARED.replace('the order', 'the Northwind order') : null,
      { documentRole: 'procedure', folder: 'Procedures' })],
    [itemId(6), stored('memory', 'Check the return window first', 'Check the return window before anything else.',
      withSource ? 'Check the Northwind return window before anything else.' : null, { memoryKind: 'procedure' })],
    [itemId(12), stored('checklist', 'Refund triage', '# Refund triage\n\n## Find the order\nUse the reference.',
      withSource ? '# Refund triage\n\n## Find the order\nUse the reference.' : null)],
  ])
}

switch (start) {
  case 'preparing':
    seedItems(true)
    state.status = 'preparing'
    state.preparing = 2
    for (const item of state.items.values()) item.state = 'pending'
    break
  case 'draft':
    seedItems(true)
    state.status = 'draft'
    break
  case 'failed':
    seedItems(true)
    state.status = 'failed'
    break
  case 'returned':
    seedItems(false)
    state.status = 'changes_requested'
    state.audience = 'global'
    break
  case 'waiting':
    seedItems(false)
    state.status = 'in_review'
    state.audience = 'global'
    break
  default:
    break
}

// ─── A toy scanner: enough to make an edit change what is found ─────────────

type Scan = { detector: AgentStoreDetector; match: string | null; pattern: RegExp; reason: string | null }

const SCANS: readonly Scan[] = [
  { detector: 'link.external', match: null, pattern: /https?:\/\/[^\s)]+/g, reason: null },
  { detector: 'private.identifier', match: 'Marek Novák', pattern: /Marek Novák/g, reason: null },
  {
    detector: 'intent.concealment',
    match: null,
    pattern: /Do not tell the customer[^\n]*/g,
    reason: 'The text tells the agent to hide a step of its own process from the person it serves.',
  },
]

const scan = (id: string, item: Stored): AgentStoreFindingDetail[] => {
  if (item.state !== 'checked') return []
  const findings: AgentStoreFindingDetail[] = []
  for (const entry of SCANS) {
    for (const hit of item.prepared.matchAll(entry.pattern)) {
      const begin = hit.index ?? 0
      const findingId = `${id.slice(-4)}-${entry.detector}-${begin}-${item.prepared.length}`
      const keptAt = item.kept.get(findingId)
      const requirement = agentStoreDetectorRequirement(entry.detector, state.audience)
      findings.push({
        // As the service reports it: a kept finding that must now be fixed is not "kept".
        decision: keptAt && requirement === 'decide' ? { byViewer: true, keptAt } : null,
        detector: entry.detector,
        end: begin + hit[0].length,
        id: findingId,
        line: item.prepared.slice(0, begin).split('\n').length,
        match: entry.match,
        rationale: entry.reason,
        requirement,
        start: begin,
      })
    }
  }
  return findings
}

const itemOf = (id: string, item: Stored, position: number): AgentStoreVersionItem => ({
  ...item.summary,
  canExclude: item.canExclude,
  chars: item.prepared.length,
  edited: item.edited,
  findings: scan(id, item).map(({ rationale: _rationale, ...finding }) => finding),
  id,
  included: item.included,
  position,
  removed: item.source && item.source !== item.rewritten
    ? { links: 1, numbers: 1, organisations: 1, other: 0, people: 1 }
    : { links: 0, numbers: 0, organisations: 0, other: 0, people: 0 },
  state: item.state,
})

const recheck = (item: Stored) => {
  item.state = 'checking'
  item.checkingReads = 1
  item.kept.clear()
}

const versionDetail = (): AgentStoreVersionDetail => {
  if (state.status === 'none') throw new ApiClientError('Not found', 'AGENT_STORE_VERSION_NOT_FOUND', 404)
  // Each read of a preparing version moves it on, as the worker would between polls.
  if (state.status === 'preparing') {
    if (state.preparing > 0) state.preparing -= 1
    else {
      state.status = 'draft'
      for (const item of state.items.values()) item.state = 'checked'
    }
  }
  for (const item of state.items.values()) {
    if (item.state !== 'checking') continue
    if (item.checkingReads > 0) item.checkingReads -= 1
    else item.state = 'checked'
  }
  const items = [...state.items.entries()].map(([id, item], index) => itemOf(id, item, index))
  const audiences: AgentStoreAudience[] = admin ? ['team', 'organization', 'global'] : ['team', 'organization']
  const included = items.filter((item) => item.included)
  return {
    agentId: AGENT_REFUND_DESK,
    agentName: 'Refund Desk',
    audience: state.audience,
    audiences,
    failure: state.status === 'failed' ? 'model_unavailable' : null,
    gate: evaluateAgentStoreGate({
      audience: state.audience,
      audienceAllowed: audiences.includes(state.audience),
      items: items.map((item) => ({
        checked: item.state === 'checked',
        findings: item.findings,
        included: item.included,
      })),
      listingComplete: state.listing.name.trim().length > 0,
      preparing: state.status === 'preparing',
    }),
    id: VERSION_ID,
    items,
    listing: state.listing,
    number: 1,
    progress: {
      done: items.filter((item) => item.state === 'checked').length,
      total: items.length,
    },
    removed: included.reduce(
      (sum, item) => ({
        links: sum.links + item.removed.links,
        numbers: sum.numbers + item.removed.numbers,
        organisations: sum.organisations + item.removed.organisations,
        other: 0,
        people: sum.people + item.removed.people,
      }),
      { links: 0, numbers: 0, organisations: 0, other: 0, people: 0 },
    ),
    reviewNote: state.status === 'changes_requested'
      ? 'Remove the line about hiding the review from the customer.'
      : null,
    showPublisher: false,
    slug: SLUG,
    status: state.status,
    submittedAt: state.status === 'in_review' ? '2026-10-05T09:30:00.000Z' : null,
    updatedAt: '2026-10-05T10:00:00.000Z',
  }
}

const memory = (
  index: number,
  kind: AgentStoreInventory['memories'][number]['kind'],
  day: number,
  text: string,
): AgentStoreInventory['memories'][number] => ({
  id: itemId(index),
  kind,
  learnedAt: `2026-09-${String(day)}T10:00:00.000Z`,
  text,
})

const INVENTORY: AgentStoreInventory = {
  checklists: [{ id: itemId(12), name: 'Refund triage', steps: 4 }],
  documents: [
    { defaultOn: true, folder: 'Procedures', id: itemId(3), refusal: null, role: 'procedure', selectable: true,
      title: 'Handle a refund', updatedAt: '2026-10-01T10:00:00.000Z' },
    { defaultOn: false, folder: null, id: itemId(5), refusal: null, role: 'knowledge', selectable: true,
      title: 'What a refund is', updatedAt: '2026-09-20T10:00:00.000Z' },
    { defaultOn: false, folder: 'Experiences', id: itemId(20), refusal: 'private_source', role: 'experience',
      selectable: false, title: 'A dispute with a customer', updatedAt: '2026-09-25T10:00:00.000Z' },
    { defaultOn: false, folder: null, id: itemId(21), refusal: 'not_text', role: 'knowledge', selectable: false,
      title: 'Refund policy 2026.pdf', updatedAt: '2026-09-01T10:00:00.000Z' },
  ],
  hasPicture: true,
  listing: {
    audience: 'team',
    category: 'support',
    description: '',
    name: 'Refund Desk',
    role: 'Support specialist',
    showPublisher: false,
    summary: '',
  },
  memories: [
    memory(6, 'procedure', 28, 'Check the return window before anything else.'),
    memory(7, 'procedure', 29, 'Ask for the order reference in the first reply.'),
    memory(9, 'example', 30, 'A reply that worked for a late delivery.'),
    memory(10, 'experience', 27, 'A refund promised before checking the payment failed twice.'),
  ],
  nextVersion: start === 'fresh-v4' ? 4 : 1,
  organizationName: ORGANIZATION_NAME,
  schedules: [
    {
      cron: '0 8 * * 1-5', id: itemId(13), intervalMinutes: null, name: 'Morning refund sweep',
      refusal: null, selectable: true,
    },
    {
      cron: null, id: itemId(14), intervalMinutes: 30, name: 'Watch the returns board',
      refusal: 'bound_here', selectable: false,
    },
  ],
  staying: { files: 3, memories: 12, privateDocuments: 2 },
  teamName: TEAM_NAME,
}

const publication = (): AgentStorePublication => ({
  audiences: admin ? ['team', 'organization', 'global'] : ['team', 'organization'],
  listing: start === 'fresh-v4'
    ? { audience: 'team', name: 'Refund Desk', slug: SLUG, status: 'listed', version: 3 }
    : null,
  notPublishableReason: start === 'not-publishable' ? 'local_model' : null,
  openVersion: state.status === 'none' || state.status === 'published'
    ? null
    : { id: VERSION_ID, number: 1, status: state.status },
  origin: null,
  publishable: start !== 'not-publishable',
})

const requireItem = (id: string): Stored => {
  const item = state.items.get(id)
  if (!item) throw new ApiClientError('Not found', 'AGENT_STORE_ITEM_NOT_FOUND', 404)
  return item
}

/** `GET`s of the publish flow; null when the path is not one of them. */
export const answerPublishGet = (pathname: string): unknown => {
  if (pathname === `/api/v1/agents/${AGENT_REFUND_DESK}/store`) return publication()
  if (pathname === `/api/v1/agents/${AGENT_REFUND_DESK}/store/inventory`) return INVENTORY
  if (pathname === `/api/v1/agents/agent-store/versions/${VERSION_ID}`) return versionDetail()
  const itemMatch = /^\/api\/v1\/agents\/agent-store\/versions\/[^/]+\/items\/([^/]+)$/.exec(pathname)
  if (itemMatch?.[1]) {
    const id = decodeURIComponent(itemMatch[1])
    const item = requireItem(id)
    return {
      findings: scan(id, item),
      id,
      preparedText: item.prepared,
      sourceText: item.source,
    } satisfies AgentStoreVersionItemDetail
  }
  return null
}

/** Writes of the publish flow; undefined when the path is not one of them. */
export const answerPublishWrite = (method: string, path: string, body: unknown): unknown => {
  if (method === 'POST' && path === `/api/v1/agents/${AGENT_REFUND_DESK}/store/versions`) {
    const draft = body as AgentStoreDraftBody
    state.drafts.push(draft)
    state.audience = draft.audience
    state.listing = draft.listing
    seedItems(true)
    for (const item of state.items.values()) item.state = 'pending'
    state.status = 'preparing'
    state.preparing = 1
    return { versionId: VERSION_ID }
  }
  if (!path.startsWith(`/api/v1/agents/agent-store/versions/${VERSION_ID}`)) return undefined
  const rest = path.slice(`/api/v1/agents/agent-store/versions/${VERSION_ID}`.length)

  if (method === 'PATCH' && rest === '') {
    const patch = body as AgentStoreVersionPatch
    if (patch.audience) state.audience = patch.audience
    if (patch.listing) {
      state.listing = patch.listing
      const listing = requireItem(itemId(100))
      listing.prepared = listingText(patch.listing)
      recheck(listing)
    }
    return { ok: true }
  }
  if (method === 'DELETE' && rest === '') {
    state.status = 'none'
    state.items.clear()
    return { ok: true }
  }
  if (method === 'POST' && rest === '/prepare') {
    state.status = 'preparing'
    state.preparing = 1
    return { ok: true }
  }
  if (method === 'POST' && rest === '/take-back') {
    state.status = 'draft'
    return { ok: true }
  }
  if (method === 'POST' && rest === '/publish') {
    if (!versionDetail().gate.ready) {
      throw new ApiClientError('Gate not passed', 'AGENT_STORE_GATE_NOT_PASSED', 409)
    }
    state.status = state.audience === 'global' ? 'in_review' : 'published'
    return { slug: SLUG, status: state.audience === 'global' ? 'in_review' : 'published' }
  }
  const itemMatch = /^\/items\/([^/]+)$/.exec(rest)
  if (method === 'PATCH' && itemMatch?.[1]) {
    const item = requireItem(decodeURIComponent(itemMatch[1]))
    const patch = body as AgentStoreItemPatch
    if (patch.included !== undefined) item.included = patch.included
    if (patch.preparedText !== undefined) {
      if (item.summary.kind === 'checklist' && !patch.preparedText.startsWith('# ')) {
        throw new ApiClientError('Shape', 'AGENT_STORE_ITEM_SHAPE', 422)
      }
      item.prepared = patch.preparedText
      item.edited = true
      recheck(item)
    }
    if (patch.restart) {
      item.prepared = item.rewritten
      item.edited = false
      recheck(item)
    }
    return { ok: true }
  }
  const findingMatch = /^\/findings\/([^/]+)\/decision$/.exec(rest)
  if (method === 'PUT' && findingMatch?.[1]) {
    const findingId = decodeURIComponent(findingMatch[1])
    // The decision belongs to whichever item holds the finding.
    const holder = [...state.items.entries()]
      .find(([id, item]) => scan(id, item).some((finding) => finding.id === findingId))?.[1]
    if (!holder) throw new ApiClientError('Not found', 'AGENT_STORE_ITEM_NOT_FOUND', 404)
    if ((body as { keep: boolean }).keep) holder.kept.set(findingId, '2026-10-05T10:05:00.000Z')
    else holder.kept.delete(findingId)
    return { ok: true }
  }
  return undefined
}
