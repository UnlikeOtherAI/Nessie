import { z } from 'zod'
import {
  appTrustState,
  AppSearchToolInputSchema,
  AppSearchToolOutputSchema,
  type AppSearchResult,
  type AppSearchSupport,
  type AppSearchToolInput,
  type AppSearchToolOutput,
  type AppSummaryRecord,
} from '@nessie/schemas'
import { listStoreApps } from '@nessie/mcp-manage'

import { coverProviderInputComponent } from '../execute/provenanced-provider-input.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import {
  APP_VETTING_SYSTEM_PROMPT,
  appSearchNote,
  appVettingRequest,
  type AppSearchNoteFacts,
  type AppVettingListing,
} from './app-search-copy.js'
import { offerableCatalogWhere } from './app-setup.js'

/** How many unreviewed matches, in search rank, the helper is asked about. */
export const APP_VETTING_CANDIDATE_LIMIT = 20
/** The helper keeps at most this many; the copy tells it the same. */
const APP_VETTING_KEEP_LIMIT = 3
const APP_VETTING_DESCRIPTION_CHARS = 300
const DEFAULT_LIMIT = 5

const VettingAnswerSchema = z.object({ suitable: z.array(z.string()) })

/** Catalogue facts the store summary does not carry. Read server-side only; none is returned. */
export type AppListingFacts = {
  id: string
  organizationId: string | null
  registryName: string | null
  websiteUrl: string | null
  repositoryUrl: string | null
  defaultTransportConfig: unknown
  ownedCatalogLifecycle: string | null
  ownedCatalogEvidence: unknown
}

/** The source reference the owned catalogue writes for an entry Nessie curated itself (`owned-catalog/projection.ts`). */
const NESSIE_CURATION_SOURCE_ID = 'nessie-curation'

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

/**
 * An instance-wide row whose active owned-catalogue entry Nessie curated: the
 * service's own app, listed by Nessie and not yet tested by it. A structural
 * read of the stored evidence, never of the listing's words.
 */
const isNessieCurated = (facts: AppListingFacts): boolean => {
  if (facts.organizationId !== null || facts.ownedCatalogLifecycle !== 'active') return false
  const refs = record(facts.ownedCatalogEvidence)?.sourceRefs
  return Array.isArray(refs) && refs.some((ref) => record(ref)?.sourceId === NESSIE_CURATION_SOURCE_ID)
}

type Ranked = { app: AppSummaryRecord; facts: AppListingFacts; support: AppSearchSupport }

/** First match wins; every input is structural (counts, trust state, stored evidence, ownership), never the words. */
const supportOf = (app: AppSummaryRecord, facts: AppListingFacts, organizationId: string): AppSearchSupport => {
  if (app.connectionCount > 0) return 'connected'
  const trust = appTrustState(app)
  if (trust === 'made') return 'nessie_made'
  if (trust === 'reviewed') return 'nessie_reviewed'
  if (isNessieCurated(facts)) return 'nessie_curated'
  if (facts.organizationId === organizationId) return 'organisation'
  return 'not_reviewed'
}

/**
 * The endpoint's host, only for an instance-wide listing. An organisation's
 * own endpoint never leaves the server, and no path, query or credential ever
 * does: `defaultTransportConfig` can hold a key, so only `url`'s hostname is read.
 */
const endpointHostOf = (facts: AppListingFacts): string | null => {
  if (facts.organizationId !== null) return null
  const config = facts.defaultTransportConfig
  const url = config && typeof config === 'object' && !Array.isArray(config)
    ? (config as Record<string, unknown>).url : undefined
  if (typeof url !== 'string') return null
  try {
    return new URL(url).hostname || null
  } catch {
    return null
  }
}

const toListing = ({ app, facts }: Ranked): AppVettingListing => ({
  catalogEntryId: app.id,
  displayName: app.displayName,
  registryName: facts.registryName,
  vendor: app.vendor,
  websiteUrl: facts.websiteUrl,
  repositoryUrl: facts.repositoryUrl,
  endpointHost: endpointHostOf(facts),
  description: app.shortDescription.slice(0, APP_VETTING_DESCRIPTION_CHARS),
})

const toResult = ({ app, support }: Ranked): AppSearchResult => ({
  authMethod: app.authMethod,
  capabilityCount: app.toolCount,
  catalogEntryId: app.id,
  displayName: app.displayName,
  iconUrl: app.iconUrl,
  shortDescription: app.shortDescription,
  support,
})

/**
 * Ask the low-cost helper which unreviewed listings the service's own maker
 * publishes. Fails closed: no helper, a thrown call, invalid JSON or an
 * unparseable answer is `null`, and no unreviewed app is offered. The
 * helper's text never reaches the tool result; only ids it was given survive.
 */
const vetUnreviewed = async (
  context: Pick<BuiltinToolRuntimeContext, 'lowCostHelper' | 'signal'>,
  need: string,
  candidates: readonly Ranked[],
): Promise<Ranked[] | null> => {
  if (!context.lowCostHelper) return null
  const messages = [
    coverProviderInputComponent({ role: 'system' as const, content: APP_VETTING_SYSTEM_PROMPT }, 'prompt_system'),
    coverProviderInputComponent({ role: 'user' as const,
      content: appVettingRequest(need, candidates.map(toListing)) }, 'tool_result'),
  ]
  let suitable: string[]
  try {
    const answer = await context.lowCostHelper('app-vetting', messages, context.signal)
    const parsed = VettingAnswerSchema.safeParse(JSON.parse(answer.text) as unknown)
    if (!parsed.success) return null
    suitable = parsed.data.suitable
  } catch (error) {
    // A stopped run stops; every other failure is the closed answer.
    if (context.signal?.aborted) throw error
    return null
  }
  const byId = new Map(candidates.map((candidate) => [candidate.app.id, candidate]))
  const kept: Ranked[] = []
  for (const id of new Set(suitable)) {
    const candidate = byId.get(id)
    if (candidate) kept.push(candidate)
    if (kept.length === APP_VETTING_KEEP_LIMIT) break
  }
  return kept
}

/**
 * Tier the store's ranked matches by why each may be offered. `facts` holds a
 * row only for an app the connect request would accept; any other match is
 * dropped. Unreviewed matches are offered only after the helper keeps them.
 * The query goes to the helper verbatim; nothing here reads its words.
 */
export const tierAppSearch = async (input: {
  apps: readonly AppSummaryRecord[]
  facts: readonly AppListingFacts[]
  organizationId: string
  args: AppSearchToolInput
  context: Pick<BuiltinToolRuntimeContext, 'lowCostHelper' | 'signal'>
}): Promise<AppSearchToolOutput> => {
  const { apps, args, context, organizationId } = input
  const limit = args.limit ?? DEFAULT_LIMIT
  const factsById = new Map(input.facts.map((row) => [row.id, row]))
  const ranked: Ranked[] = apps.flatMap((app) => {
    const facts = factsById.get(app.id)
    return facts ? [{ app, facts, support: supportOf(app, facts, organizationId) }] : []
  })

  const supported = [
    ...ranked.filter((entry) => entry.support === 'connected'),
    ...ranked.filter((entry) => entry.support !== 'connected' && entry.support !== 'not_reviewed'),
  ]
  const unreviewed = ranked.filter((entry) => entry.support === 'not_reviewed')

  let kept: Ranked[] = []
  let noteFacts: AppSearchNoteFacts = { kind: 'supported' }
  if (args.includeUnreviewed === true || supported.length === 0) {
    const candidates = unreviewed.slice(0, APP_VETTING_CANDIDATE_LIMIT)
    const vetted = candidates.length === 0 ? [] : await vetUnreviewed(context, args.query, candidates)
    if (vetted === null) {
      noteFacts = { kind: 'unavailable', supported: supported.length }
    } else {
      kept = vetted
      noteFacts = { kind: 'vetted', checked: candidates.length, kept: kept.length, supported: supported.length }
    }
  }

  // Asked for the wider catalogue because the supported apps did not fit: those it kept lead.
  const ordered = args.includeUnreviewed === true ? [...kept, ...supported] : [...supported, ...kept]
  return AppSearchToolOutputSchema.parse({
    apps: ordered.slice(0, limit).map(toResult),
    note: appSearchNote(noteFacts),
  })
}

/**
 * `app_search`: the store's own ranked search, narrowed to what a connection
 * card may offer and tiered by `tierAppSearch`.
 */
export const runAppSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AppSearchToolInputSchema.parse(input)
  const limit = args.limit ?? DEFAULT_LIMIT
  const member = await resolveActingMember(context)
  const { apps } = await listStoreApps(context.prisma, member.actorContext, { query: args.query })
  // The connect request's own condition: an app this read drops, the card would refuse.
  const facts: AppListingFacts[] = apps.length === 0 ? [] : await context.prisma.mcpCatalogEntry.findMany({
    where: offerableCatalogWhere(member, apps.map((app) => app.id)),
    select: { id: true, organizationId: true, registryName: true, websiteUrl: true, repositoryUrl: true,
      defaultTransportConfig: true, ownedCatalogLifecycle: true, ownedCatalogEvidence: true },
  })
  const output = await tierAppSearch({
    apps, facts, organizationId: member.actorContext.tenant.organizationId, args, context,
  })
  return {
    inputSummary: `query=${JSON.stringify(args.query)} limit=${limit}`
      + (args.includeUnreviewed === true ? ' includeUnreviewed=true' : ''),
    outputPreview: JSON.stringify(output),
    toolName: 'app_search',
  }
}
