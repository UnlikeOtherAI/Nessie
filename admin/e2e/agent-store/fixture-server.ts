import { ApiClientError, type ApiClient } from '@nessie/client-core'
import type {
  AgentListingDetail,
  AgentListingSummary,
  AgentStoreAudienceFilter,
  AgentStoreCategory,
  AgentStoreListResponse,
  AgentStorePublication,
  NessieRecruitHired,
  NessieRecruitsResponse,
} from '@nessie/schemas'

import { answerApps, answerAppDetail, answerAppReconnect } from './fixture-apps'
import { answerPublishGet, answerPublishWrite } from './fixture-publish'
import { answerReviewGet, answerReviewWrite } from './fixture-review'
import {
  AGENT_NEW,
  CATEGORY_ORDER,
  ITEM_TEXT,
  LISTINGS,
  MINE_ROWS,
  MODEL_OPTIONS,
  MODEL_TIERS,
  PUBLISHABLE_AGENTS,
  REFUND_ITEMS,
  REFUND_PLAN,
  WRITER_DETAIL,
  WRITER_ITEMS,
  WRITER_PLAN,
  manageOf,
  refundDetail,
} from './fixture-data'

/**
 * The store's server, played in the page. It narrows and counts as the real
 * one does — the screens must never do either — records every write for the
 * runner, and takes its mood from `?…` so one page can be each state.
 */

const params = new URLSearchParams(location.search)

export type FixtureCall = { body: unknown; method: string; path: string }

export const fixtureState = {
  calls: [] as FixtureCall[],
  storeReads: [] as string[],
  reads: { listing: 0, plan: 0, models: 0, tiers: 0 },
  /** `empty` (nothing published), `error` (the list read fails) or the store as stocked. */
  store: params.get('store') ?? 'stocked',
  /** How the reader stands toward Refund Desk: `new`, `installed`, `refused`. */
  viewer: params.get('viewer') ?? 'new',
  /** A manager's view of Refund Desk: none, or one of the Manage states. */
  manage: params.get('manage'),
  /** `team` shows the listing as a team's own, unreviewed, with kept findings. */
  listingAudience: params.get('listingAudience') ?? 'global',
  /** Makes the install refuse with a known code. */
  failInstall: params.get('failInstall') === '1',
  /**
   * The Sales Director on the "Provided by Nessie" shelf: `hire` (it can be
   * hired), `unavailable` (its sales method is not published yet; a platform
   * superuser also gets the link to it), `hired` (the team has it), `reader`
   * (published, but this reader may not create agents) or `none`.
   */
  recruit: params.get('recruit') ?? 'hire',
}
Object.assign(window, { __agentStore: fixtureState })

/** The Sales Director this team hired, in `recruit=hired` and after a Hire. */
export const HIRED_SALES_DIRECTOR = '7a000000-0000-4000-8000-000000000001'
const SALES_SKILL = '7a000000-0000-4000-8000-000000000002'

const answerRecruits = (): NessieRecruitsResponse => {
  const mood = fixtureState.recruit
  if (mood === 'none') return { recruits: [] }
  const superAdmin = params.get('superAdmin') === '1'
  const available = mood !== 'unavailable'
  return { recruits: [{
    // The Sales Director's job needs nothing beyond its setup rows.
    access: [],
    agentCount: 1,
    available,
    canHire: mood !== 'reader',
    hiredAgentId: mood === 'hired' ? HIRED_SALES_DIRECTOR : null,
    key: 'sales-director',
    // The definition that ships: the shelf shows the app's own translated words.
    listing: null,
    minimumAge: null,
    offeredTo: 'adults',
    skillReview: !available && superAdmin ? { skillId: SALES_SKILL } : null,
  }] }
}

const SHELF_LIMIT = 12
const PAGE_LIMIT = 48

const visibleListings = (): AgentListingSummary[] => (fixtureState.store === 'empty' ? [] : LISTINGS)

const answerList = (search: URLSearchParams): AgentStoreListResponse => {
  if (fixtureState.store === 'error') throw new ApiClientError('Internal error', 'INTERNAL', 500)
  const all = visibleListings()
  const audience = (search.get('audience') ?? 'all') as AgentStoreAudienceFilter
  const category = search.get('category') as AgentStoreCategory | null
  const query = (search.get('query') ?? '').trim().toLowerCase()
  const offset = Number(search.get('offset') ?? '0')

  const inAudience = all.filter((entry) => audience === 'all' || entry.audience === audience)
  const matching = query
    ? inAudience.filter((entry) => `${entry.name} ${entry.summary} ${entry.role}`.toLowerCase().includes(query))
    : inAudience
  const categories = CATEGORY_ORDER
    .map((entry) => ({ category: entry, count: matching.filter((row) => row.category === entry).length }))
    .filter((entry) => entry.count > 0)
  const audienceCounts = {
    all: all.length,
    global: all.filter((entry) => entry.audience === 'global').length,
    organization: all.filter((entry) => entry.audience === 'organization').length,
    team: all.filter((entry) => entry.audience === 'team').length,
  }
  const listings = query
    ? matching.slice(0, 100)
    : category
      ? matching.filter((entry) => entry.category === category).slice(offset, offset + PAGE_LIMIT)
      : CATEGORY_ORDER.flatMap((entry) => matching.filter((row) => row.category === entry).slice(0, SHELF_LIMIT))
  return { audienceCounts, categories, listings }
}

const answerDetail = (slug: string): AgentListingDetail => {
  if (slug === WRITER_DETAIL.slug) return WRITER_DETAIL
  if (slug !== 'refund-desk') {
    throw new ApiClientError('Not found', 'AGENT_STORE_LISTING_NOT_FOUND', 404)
  }
  const team = fixtureState.listingAudience === 'team'
  const manage = (() => {
    switch (fixtureState.manage) {
      case 'listed': return manageOf()
      case 'draft': return manageOf({
        openVersion: {
          audience: 'global', id: 'e0000000-0000-4000-8000-000000000001', number: 4, status: 'draft',
          updatedAt: '2026-10-05T08:00:00.000Z',
        },
      })
      case 'changes': return manageOf({
        lastDecision: {
          decidedAt: '2026-10-05T07:00:00.000Z',
          decision: 'changes_requested',
          note: 'Remove the customer story from the working rules.',
        },
        openVersion: {
          audience: 'global', id: 'e0000000-0000-4000-8000-000000000001', number: 4,
          status: 'changes_requested', updatedAt: '2026-10-05T08:00:00.000Z',
        },
      })
      case 'source-gone': return manageOf({ canPublishVersion: false, sourceAgentId: null })
      case 'reviewer': return manageOf({ canRemove: true, canWithdraw: false })
      case 'withdrawn': return manageOf({ canWithdraw: false })
      default: return null
    }
  })()
  return refundDetail({
    ...(team ? {
      audience: 'team',
      checks: {
        checkedAt: '2026-10-03T14:20:00.000Z',
        kept: [
          { detector: 'intent.concealment', itemId: REFUND_ITEMS[1]!.id, itemTitle: 'personality.md' },
          { detector: 'private.identifier', itemId: REFUND_ITEMS[2]!.id, itemTitle: 'Handle a refund' },
        ],
        reviewedAt: null,
      },
      installCount: null,
      publisherName: null,
    } : {}),
    ...(fixtureState.manage === 'withdrawn' ? { audience: null, status: 'withdrawn' } : {}),
    installs: fixtureState.viewer === 'installed'
      ? [{ agentId: AGENT_NEW, agentName: 'Refund Desk', version: 2 }]
      : [],
    manage,
    viewer: fixtureState.viewer === 'refused'
      ? { canInstall: false, installRefusal: 'cannot_create_agents' }
      : { canInstall: true, installRefusal: null },
  })
}

/** An agent somebody added from the store, on its own About tab: `?origin=` is how far its set-up got. */
const addedAgentStore = (): AgentStorePublication => {
  const origin = params.get('origin') ?? 'pending'
  const loaded = fixtureState.calls.some((call) => call.path.endsWith('/store/load-learned'))
  return {
    audiences: ['team', 'organization'],
    listing: origin === 'published'
      ? { audience: 'team', name: 'Refund Desk', slug: 'refund-desk', status: 'listed', version: 2 }
      : null,
    notPublishableReason: null,
    openVersion: origin === 'published'
      ? { id: 'e0000000-0000-4000-8000-000000000001', number: 3, status: 'draft' }
      : null,
    origin: origin === 'none' || origin === 'published' ? null : {
      canLoadLearned: params.get('origin-reader') !== '1',
      learned: { filed: loaded ? 6 : 4, total: 6 },
      listing: origin === 'gone' ? null : { name: 'Refund Desk', slug: 'refund-desk' },
      newerVersion: origin === 'gone' ? null : 3,
      pending: origin === 'settled'
        ? { apps: [], grants: [], pausedSchedules: 0 }
        : {
          apps: [{ appSlug: 'zendesk', catalogueKey: 'zendesk', name: 'Zendesk', state: 'connectable' }],
          grants: ['mailbox'],
          pausedSchedules: 1,
        },
      version: 2,
    },
    publishable: true,
  }
}

const recordRead = (name: keyof typeof fixtureState.reads) => {
  fixtureState.reads[name] += 1
  if (params.get('failRead') === name && fixtureState.reads[name] === 1) {
    throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
  }
}

// Keep the full path so a retry that silently drops a filter fails the journey.
const recordStoreRead = (name: string, path: string) => {
  const first = !fixtureState.storeReads.includes(path)
  fixtureState.storeReads.push(path)
  if (params.get('failRead') === name && first) throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
}

const requireInstallable = (listing: AgentListingDetail) => {
  if (listing.status !== 'listed' || !listing.viewer.canInstall) {
    throw new ApiClientError('Cannot install', 'AGENT_STORE_INSTALL_REFUSED', 403)
  }
}

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  if (url.pathname === `/api/v1/agents/${AGENT_NEW}/store`) return addedAgentStore()
  const published = answerPublishGet(url.pathname)
  if (published !== null) return published
  const reviewed = answerReviewGet(url.pathname, url.searchParams)
  if (reviewed !== null) return reviewed
  if (url.pathname === '/api/v1/integrations/apps') return answerApps(url.searchParams)
  const app = /^\/api\/v1\/integrations\/apps\/([^/]+)$/.exec(url.pathname)
  if (app?.[1]) return answerAppDetail(decodeURIComponent(app[1]))
  if (url.pathname === '/api/v1/agents/models') {
    recordRead('models')
    return MODEL_OPTIONS
  }
  if (url.pathname === '/api/v1/inference/tiers') {
    recordRead('tiers')
    return MODEL_TIERS
  }
  if (url.pathname === '/api/v1/agents/agent-store/listings') {
    recordStoreRead(url.searchParams.get('query') ? 'search' : url.searchParams.has('category')
      ? 'category' : 'browse', path)
    return answerList(url.searchParams)
  }
  if (url.pathname === '/api/v1/agents/recruits') return answerRecruits()
  if (url.pathname === '/api/v1/agents/agent-store/mine') {
    recordStoreRead('mine', path)
    return { listings: MINE_ROWS }
  }
  if (url.pathname === '/api/v1/agents/agent-store/publishable-agents') {
    recordStoreRead('picker', path)
    return { agents: PUBLISHABLE_AGENTS }
  }
  // /api/v1/agents/agent-store/listings/:slug[/items[/:itemId] | /install-plan]
  const [, slug, resource, itemId] =
    /^\/api\/v1\/agents\/agent-store\/listings\/([^/]+)(?:\/(install-plan|items)(?:\/([^/]+))?)?$/.exec(url.pathname) ?? []
  if (slug) {
    const detail = answerDetail(decodeURIComponent(slug))
    if (!resource) {
      recordRead('listing')
      return detail
    }
    const writer = detail.slug === WRITER_DETAIL.slug
    if (resource === 'install-plan' && !itemId) {
      recordRead('plan')
      requireInstallable(detail)
      const plan = writer ? WRITER_PLAN : REFUND_PLAN
      return params.get('modelMissing') === '1' ? { ...plan, modelHint: null, modelTier: null } : plan
    }
    if (resource === 'items') {
      recordStoreRead(itemId ? 'text' : 'items', path)
      const items = writer ? WRITER_ITEMS : REFUND_ITEMS
      if (!itemId) return { items }
      const item = decodeURIComponent(itemId)
      if (!items.some(entry => entry.id === item)) {
        throw new ApiClientError('Not found', 'AGENT_STORE_LISTING_NOT_FOUND', 404)
      }
      return { id: item, text: ITEM_TEXT[item] ?? `The text of ${item}.` }
    }
  }
  throw new Error(`The fixture has no answer for GET ${path}`)
}

const write = (method: string) => async (path: string, body?: unknown): Promise<unknown> => {
  fixtureState.calls.push({ body: body ?? null, method, path })
  if (method === 'POST') {
    const reconnected = answerAppReconnect(path)
    if (reconnected) return reconnected
  }
  if (method === 'POST' && path === `/api/v1/agents/${AGENT_NEW}/store/load-learned`) {
    return addedAgentStore().origin
  }
  const published = answerPublishWrite(method, path, body)
  if (published !== undefined) return published
  const reviewed = answerReviewWrite(method, path, body)
  if (reviewed !== undefined) return reviewed
  if (method === 'POST' && path === '/api/v1/agents/recruits/sales-director/hire') {
    const created = fixtureState.recruit !== 'hired'
    fixtureState.recruit = 'hired'
    return { afterImport: false, agentId: HIRED_SALES_DIRECTOR, created, name: 'Sales Director',
      setup: { items: [], recruitKey: 'sales-director' }, subAgentCount: 0 } satisfies NessieRecruitHired
  }
  if (method === 'POST' && (path === '/api/v1/agents/agent-store/listings/refund-desk/install'
    || path === `/api/v1/agents/agent-store/listings/${WRITER_DETAIL.slug}/install`)) {
    requireInstallable(answerDetail(path.split('/').at(-2) ?? ''))
    if (fixtureState.failInstall) {
      throw new ApiClientError('Choice invalid', 'AGENT_STORE_INSTALL_CHOICE_INVALID', 409)
    }
    const name = (body as { name: string }).name
    return { agentId: AGENT_NEW, name }
  }
  if (method === 'POST' && path === '/api/v1/agents/agent-store/listings/refund-desk/withdraw') {
    fixtureState.manage = 'withdrawn'
    return { ok: true }
  }
  if (method === 'POST' && path === '/api/v1/agents/agent-store/listings/refund-desk/remove') return { ok: true }
  throw new Error(`The fixture has no answer for ${method} ${path}`)
}

export const fixtureClient = {
  delete: write('DELETE'),
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
  patch: write('PATCH'),
  post: write('POST'),
  put: write('PUT'),
} as unknown as ApiClient
