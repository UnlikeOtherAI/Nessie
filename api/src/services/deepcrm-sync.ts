import type { Prisma, PrismaClient } from '@prisma/client'
import {
  McpError,
  type McpClientManager,
  type McpConnectionId,
  type McpToolDescriptor,
} from '@nessie/mcp-client'
import {
  applyMcpRequestIdentity,
  assertDeepCrmToolList,
  createInstance,
  DEEP_CRM_TOOL_LIST_ETAG_META_KEY,
  DeepCrmProjectionError,
  runWithProductTransitionLock,
  withInstanceMcpConnection,
  type DeepCrmSyncIdentity,
  type ManagerFactory,
} from '@nessie/mcp-manage'
import { classifyUoaExchangeFailure, UoaDelegatedIdentityError } from '@nessie/runtime'
import {
  DEEP_CRM_GUIDE_TEXT_MAX_BYTES,
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmGuideTextSchema,
  DeepCrmSyncStateSchema,
  type AuthorizedActionContext,
  type DeepCrmGuideText,
  type DeepCrmSyncState,
} from '@nessie/schemas'

import type { DeepCrmConnection } from './comms/customer-provider-resolution.js'

/**
 * Reading DeepCRM's `tools/list`, prompts and help resources as a person, and
 * keeping a team's projection and sync state current
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md, team-enablement.md
 * → "Sync and repair"). The probe runs before any transaction, so a DeepCRM
 * that does not answer never holds a lock, and a probe that fails leaves the
 * previous projection exactly as it was.
 */

/** Why a sync could not read the list, or why it was refused. */
export type DeepCrmSyncFailureReason =
  /** The team's CRM is not DeepCRM. */
  | 'not_team_crm'
  /** The caller may not configure the team's CRM. */
  | 'forbidden'
  /** UOA refused the person the probe signs as, or the session has no UOA identity. */
  | 'sign_in_required'
  /** This Nessie holds no DeepCRM app key or UOA signer, or no published catalog entry. */
  | 'not_configured'
  /** DeepCRM, or UOA on its behalf, did not answer. */
  | 'deepcrm_unreachable'
  /** UOA or DeepCRM refused Nessie itself: an operator problem, not a person's. */
  | 'deployment_fault'
  /** The list would replace a good one with a broken one. */
  | 'malformed_list'

export class DeepCrmSyncFailure extends Error {
  override readonly name = 'DeepCrmSyncFailure'

  constructor(readonly reason: DeepCrmSyncFailureReason, message: string) {
    super(message)
  }
}

/** Failures that describe DeepCRM's health rather than the caller's standing. */
const HEALTH_REASONS: ReadonlySet<DeepCrmSyncFailureReason> = new Set([
  'deepcrm_unreachable', 'deployment_fault', 'malformed_list',
])

const LIST_TIMEOUT_MS = 20_000
const GUIDE_TIMEOUT_MS = 5_000

export type DeepCrmTeamRef = { externalOrgId: string; externalTeamId: string }
export type DeepCrmProbePerson = { subject: string; tokenVersion: number }

export type DeepCrmFreshList = {
  unchanged: false
  toolListEtag: string | null
  descriptors: McpToolDescriptor[]
  guides: DeepCrmGuideText[]
}
export type DeepCrmProbe = { unchanged: true; toolListEtag: string } | DeepCrmFreshList

export type DeepCrmProbeInput = {
  connection: DeepCrmConnection
  person: DeepCrmProbePerson
  team: DeepCrmTeamRef
  requestId: string
  /** The stored projection's etag: an equal answer skips the guides and the projection. */
  knownEtag?: string | null
  managerFactory?: ManagerFactory
}
export type DeepCrmProbeFn = (input: DeepCrmProbeInput) => Promise<DeepCrmProbe>

const classifyProbeFailure = (error: unknown): DeepCrmSyncFailure => {
  if (error instanceof DeepCrmSyncFailure) return error
  if (error instanceof DeepCrmProjectionError) return new DeepCrmSyncFailure('malformed_list', error.message)
  if (error instanceof UoaDelegatedIdentityError) {
    const kind = error.code === 'UOA_TOKEN_EXCHANGE_FAILED'
      ? classifyUoaExchangeFailure(error.exchangeFailure)
      : 'identity'
    if (kind === 'identity') {
      return new DeepCrmSyncFailure('sign_in_required', 'Sign in with UnlikeOtherAI again to read DeepCRM\'s tools.')
    }
    if (kind === 'transient') {
      return new DeepCrmSyncFailure('deepcrm_unreachable', 'UnlikeOtherAI did not answer for DeepCRM.')
    }
    console.error('[deep-crm] delegation exchange refused Nessie', error.message)
    return new DeepCrmSyncFailure('deployment_fault', 'UnlikeOtherAI refused this Nessie\'s DeepCRM access.')
  }
  // A bare 401/403 from DeepCRM is Nessie's app key or context: never the person's.
  if (error instanceof McpError && error.kind === 'AUTH') {
    console.error('[deep-crm] DeepCRM refused Nessie', error.message)
    return new DeepCrmSyncFailure('deployment_fault', 'DeepCRM refused this Nessie.')
  }
  return new DeepCrmSyncFailure('deepcrm_unreachable', 'DeepCRM could not be reached.')
}

const stringMeta = (meta: Record<string, unknown> | undefined, key: string): string | null => {
  const value = meta?.[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

const encoder = new TextEncoder()
const TRUNCATION_MARKER = '\n[Truncated: DeepCRM\'s full text is longer than Nessie keeps.]'

/** Guide text is kept to 32 KiB of UTF-8, cut on a character, with a marker line. */
export const truncateGuideText = (text: string): string => {
  if (encoder.encode(text).length <= DEEP_CRM_GUIDE_TEXT_MAX_BYTES) return text
  const budget = DEEP_CRM_GUIDE_TEXT_MAX_BYTES - encoder.encode(TRUNCATION_MARKER).length
  let bytes = 0
  let end = 0
  for (const char of text) {
    const size = encoder.encode(char).length
    if (bytes + size > budget) break
    bytes += size
    end += char.length
  }
  return `${text.slice(0, end)}${TRUNCATION_MARKER}`
}

/** The model calls `mcp_crm_*`; a playbook naming `crm_*` would send it looking for the wrong tool. */
export const rewriteDeepCrmToolNames = (text: string): string =>
  text.replace(/\bcrm_[a-z_]+\b/g, (name) => `mcp_${name}`)

/** DeepCRM's static help resources that become guides (identity-and-forwarding.md → "Guides"). */
const HELP_GUIDES = [
  { id: 'filtering', title: 'Filtering', uri: 'crm://help/filtering' },
  { id: 'limits', title: 'Limits', uri: 'crm://help/limits' },
  { id: 'templates', title: 'Templates', uri: 'crm://templates' },
] as const

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const guide = (value: DeepCrmGuideText): DeepCrmGuideText | null => {
  const parsed = DeepCrmGuideTextSchema.safeParse({ ...value, text: truncateGuideText(value.text) })
  return parsed.success ? parsed.data : null
}

/**
 * Every guide this sync can read. A guide it cannot read is left out, and the
 * projection keeps its stored copy.
 */
const readGuides = async (manager: McpClientManager, id: McpConnectionId): Promise<DeepCrmGuideText[]> => {
  const guides: DeepCrmGuideText[] = []
  for (const help of HELP_GUIDES) {
    try {
      const read = await manager.readResource(id, help.uri, { timeoutMs: GUIDE_TIMEOUT_MS })
      const text = read.contents.map((content) => content.text).filter((part) => typeof part === 'string').join('\n')
      const etag = stringMeta(read.meta, DEEP_CRM_TOOL_LIST_ETAG_META_KEY)
      const parsed = text ? guide({ id: help.id, title: help.title, text, etag }) : null
      if (parsed) guides.push(parsed)
    } catch {
      // Kept from the last sync that could read it.
    }
  }
  let prompts: unknown[] = []
  try {
    prompts = await manager.listPrompts(id, { timeoutMs: GUIDE_TIMEOUT_MS })
  } catch {
    return guides
  }
  for (const raw of prompts) {
    const prompt = record(raw)
    if (typeof prompt.name !== 'string') continue
    const slug = prompt.name.replace(/^crm\//, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
    // A playbook is a template: its arguments stay named, never invented.
    const args = Object.fromEntries((Array.isArray(prompt.arguments) ? prompt.arguments : [])
      .map((argument) => record(argument).name)
      .filter((name): name is string => typeof name === 'string')
      .map((name) => [name, `<${name}>`]))
    try {
      const read = await manager.getPrompt(id, prompt.name, args, { timeoutMs: GUIDE_TIMEOUT_MS })
      const body = read.messages.map((message) => record(record(message).content).text)
        .filter((part): part is string => typeof part === 'string').join('\n\n')
      const text = [typeof prompt.description === 'string' ? prompt.description : null, body]
        .filter((part): part is string => Boolean(part)).join('\n\n')
      const title = typeof prompt.title === 'string' && prompt.title ? prompt.title : prompt.name
      const parsed = body ? guide({
        id: `playbook-${slug}`.slice(0, 80),
        title: title.slice(0, 200),
        text: rewriteDeepCrmToolNames(text),
        etag: stringMeta(read.meta, DEEP_CRM_TOOL_LIST_ETAG_META_KEY),
      }) : null
      if (parsed) guides.push(parsed)
    } catch {
      // Kept from the last sync that could read it.
    }
  }
  return guides
}

/**
 * Read DeepCRM's `tools/list` — and, when it moved, its guides — as one
 * person, over one connection signed with the listing context (no tool
 * binding). A list that would not project is refused here, before anything
 * is written.
 */
export const probeDeepCrmTeam: DeepCrmProbeFn = async (input) => {
  const identity = input.connection.identity
  if (!identity) throw new DeepCrmSyncFailure('not_configured', 'DeepCRM is not set up on this Nessie.')
  try {
    const headers = await identity.listCallHeaders({
      identity: input.person,
      team: input.team,
      audience: input.connection.mcpUrl,
      requestId: input.requestId,
      actor: 'human',
    })
    const transport = applyMcpRequestIdentity({
      transport: 'http',
      url: input.connection.mcpUrl,
      headers: identity.appCredentialHeaders(),
      statelessMcp: true,
    }, headers)
    return await withInstanceMcpConnection({
      transport,
      ...(input.managerFactory ? { managerFactory: input.managerFactory } : {}),
    }, async (manager, connectionId): Promise<DeepCrmProbe> => {
      const list = await manager.listToolsWithMeta(connectionId, { timeoutMs: LIST_TIMEOUT_MS })
      const toolListEtag = stringMeta(list.meta, DEEP_CRM_TOOL_LIST_ETAG_META_KEY)
      if (toolListEtag !== null && toolListEtag === input.knownEtag) return { unchanged: true, toolListEtag }
      assertDeepCrmToolList(list.tools)
      const guides = await readGuides(manager, connectionId)
      return { unchanged: false, toolListEtag, descriptors: list.tools, guides }
    })
  } catch (error) {
    throw classifyProbeFailure(error)
  }
}

/**
 * The sync identity for a person who set the team up or pressed Sync as me:
 * their subject and credential epoch, bound to the team's own UOA ids — the
 * team the six-hourly sweep's delegation is minted for.
 */
export const adoptSyncIdentity = (
  actor: AuthorizedActionContext,
  person: DeepCrmProbePerson,
  team: DeepCrmTeamRef,
  now: Date,
): DeepCrmSyncIdentity => ({
  userId: actor.actor.actorId,
  subject: person.subject,
  tokenVersion: person.tokenVersion,
  organizationId: team.externalOrgId,
  teamId: team.externalTeamId,
  capturedAt: now.toISOString(),
})

type TeamScope = { organizationId: string; teamId: string }
type Db = PrismaClient | Prisma.TransactionClient

const enablementKey = (scope: TeamScope) => ({
  organizationId_teamId_productSlug: { ...scope, productSlug: DEEP_CRM_PRODUCT_SLUG },
})

/** The team's managed DeepCRM instance: on the public catalog entry the product links, never a same-name one. */
export const findDeepCrmTeamInstance = (db: Db, scope: TeamScope) =>
  db.mcpServerInstance.findFirst({
    where: {
      organizationId: scope.organizationId,
      scopeType: 'team',
      scopeId: scope.teamId,
      catalogEntry: {
        name: DEEP_CRM_PRODUCT_SLUG,
        organizationId: null,
        visibility: 'public',
        integratedProducts: { some: { slug: DEEP_CRM_PRODUCT_SLUG } },
      },
    },
    select: { id: true },
  })

/**
 * Find or provision the team's managed instance. It carries no credential:
 * every DeepCRM call is signed by the one caller in `@nessie/runtime`, which
 * attaches Nessie's app key itself, so nothing resolves a key through the
 * instance. The transport inherits the catalog's stateless flag.
 */
export const ensureDeepCrmTeamInstance = async (
  tx: Prisma.TransactionClient,
  actorContext: AuthorizedActionContext,
  scope: TeamScope,
  mcpUrl: string,
): Promise<string> => {
  const existing = await findDeepCrmTeamInstance(tx, scope)
  if (existing) return existing.id
  const catalog = await tx.mcpCatalogEntry.findFirst({
    where: {
      name: DEEP_CRM_PRODUCT_SLUG,
      organizationId: null,
      visibility: 'public',
      status: 'published',
      integratedProducts: { some: { slug: DEEP_CRM_PRODUCT_SLUG } },
    },
    select: { id: true },
  })
  if (!catalog) {
    throw new DeepCrmSyncFailure('not_configured', 'The DeepCRM catalog entry is not published on this Nessie.')
  }
  // createInstance keeps the catalog, scope, lock and SSRF checks; the cast is
  // structural, as DeepWater's provision makes it.
  const instance = await createInstance(tx as unknown as PrismaClient, actorContext, {
    catalogEntryId: catalog.id,
    managedProvision: true,
    requiresExplicitToolGrant: false,
    scopeType: 'team',
    scopeId: scope.teamId,
    transportConfig: { transport: 'http', url: mcpUrl },
  })
  return instance.id
}

type SyncState = DeepCrmSyncState['sync']

const readSyncState = async (db: Db, scope: TeamScope): Promise<SyncState | null> => {
  const row = await db.productTeamEnablement.findUnique({ where: enablementKey(scope), select: { metadata: true } })
  const parsed = DeepCrmSyncStateSchema.safeParse(row?.metadata)
  return parsed.success ? parsed.data.sync : null
}

const writeSyncState = (tx: Prisma.TransactionClient, scope: TeamScope, sync: SyncState) =>
  tx.productTeamEnablement.update({
    where: enablementKey(scope),
    data: {
      metadata: DeepCrmSyncStateSchema.parse({
        authority: 'comms_crm_authority', sync,
      }) as unknown as Prisma.InputJsonValue,
    },
  })

/** A health transition bumps the revision the owners' alert is keyed on. */
const withHealth = (
  sync: SyncState,
  health: SyncState['health'],
  reason: string | null,
): Pick<SyncState, 'health' | 'healthReason' | 'healthRevision'> => ({
  health,
  healthReason: reason,
  healthRevision: sync.healthRevision + (sync.health === health ? 0 : 1),
})

/**
 * Record why the last attempt failed, leaving the projection as it was. Only
 * DeepCRM's own health is recorded: a person's refused sign-in says nothing
 * about the team's sync.
 */
export const recordDeepCrmSyncFailure = (
  prisma: PrismaClient,
  scope: TeamScope,
  reason: DeepCrmSyncFailureReason,
  now: Date,
): Promise<void> => {
  if (!HEALTH_REASONS.has(reason)) return Promise.resolve()
  return runWithProductTransitionLock(prisma, { ...scope, productSlug: DEEP_CRM_PRODUCT_SLUG }, async (tx) => {
    const sync = await readSyncState(tx, scope)
    if (!sync) return
    await writeSyncState(tx, scope, {
      ...sync, ...withHealth(sync, 'unavailable', reason), lastAttemptAt: now.toISOString(),
    })
  })
}

/**
 * DeepCRM answered with the etag the projection already has: only the
 * timestamps move — and the sync identity, when Sync as me adopted one.
 */
export const touchDeepCrmSyncState = (
  prisma: PrismaClient,
  scope: TeamScope,
  input: { now: Date; syncIdentity?: DeepCrmSyncIdentity },
): Promise<void> =>
  runWithProductTransitionLock(prisma, { ...scope, productSlug: DEEP_CRM_PRODUCT_SLUG }, async (tx) => {
    const sync = await readSyncState(tx, scope)
    if (!sync) return
    await writeSyncState(tx, scope, {
      ...sync,
      ...withHealth(sync, 'ok', null),
      ...(input.syncIdentity ? { identity: input.syncIdentity } : {}),
      lastAttemptAt: input.now.toISOString(),
      lastSyncedAt: input.now.toISOString(),
    })
  })

/** What the sync route needs to know before it probes: the stored projection, if any. */
export const loadDeepCrmProjectionState = async (
  prisma: PrismaClient,
  scope: TeamScope,
): Promise<{ sync: SyncState | null; projected: boolean }> => {
  const [instance, enablement] = await Promise.all([
    findDeepCrmTeamInstance(prisma, scope),
    prisma.productTeamEnablement.findUnique({ where: enablementKey(scope), select: { enabled: true, metadata: true } }),
  ])
  const parsed = DeepCrmSyncStateSchema.safeParse(enablement?.metadata)
  const sync = parsed.success ? parsed.data.sync : null
  return { sync, projected: Boolean(instance && enablement?.enabled && sync) }
}

/**
 * The whole list and its guides, whatever is stored: the enable path's read,
 * which asks with no known etag and so is always answered in full.
 */
export const readDeepCrmToolList = async (
  probe: DeepCrmProbeFn,
  input: Omit<DeepCrmProbeInput, 'knownEtag'>,
): Promise<DeepCrmFreshList> => {
  const result = await probe(input)
  if (result.unchanged) {
    throw new DeepCrmSyncFailure('malformed_list', 'DeepCRM answered a first read as unchanged.')
  }
  return result
}
