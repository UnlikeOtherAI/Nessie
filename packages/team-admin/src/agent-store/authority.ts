import type { Prisma, PrismaClient } from '@prisma/client'
import type { AgentModelTierConfig } from '../agent-model-tier-admission.js'
import { agentInTeamWhere, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import {
  isAgentAccessibleToActor,
  resolveAgentEditAuthority,
  resolveOriginalActorEntitlements,
  type AgentEditActor,
  type FileService,
  type LiveEntitlements,
} from '@nessie/runtime'
import {
  isAdminActor,
  type AgentListingAppNeed,
  type AgentStoreAudience,
  type AgentStoreNotPublishableReason,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { AGENT_STORE_AGENT_NOT_FOUND, AgentStoreError } from './errors.js'

/**
 * Who may publish an agent, to whom, and who manages a listing
 * (docs/plans/2026-10-05-agent-store/01-product.md → P2;
 * 03-architecture.md → "Routes"). Everything is resolved live on every call.
 *
 * An organisation owner's or admin's standing is `isAdminActor` on the
 * request's actor context: the API's request admission re-reads that role
 * from the live membership — UOA's live authorization for a bound
 * organisation — on every request, the standing `requireOrgAdmin` reads.
 * "May edit the agent" is `resolveAgentEditAuthority`, the rule the agent
 * page's Save obeys, and reaching it at all is `isAgentAccessibleToActor`.
 */

/**
 * The one question this package cannot answer itself: may the actor read the
 * agent's Documents home? Publishing reads every document out of disclosure
 * enforcement, so reading the agent is not enough to carry it out. The API
 * supplies the clone route's seam (`createKnowledgeAccess().buildViewer` and
 * `canReadSpace`, api/src/routes/knowledge-base-access.ts). An agent with no
 * home has nothing to refuse, exactly as the clone route reads it.
 */
export type AgentStoreAuthorityDeps = {
  canReadAgentDocumentsHome: (actor: AuthorizedActionContext, agentId: string,
    verified?: LiveEntitlements) => Promise<boolean>
}

/** What `assertAgentModelSelection` needs to read the tiers offered, exactly as `POST /api/agents` passes it. */
export type AgentStoreModelCatalogueAccess = {
  config: AgentModelTierConfig
  ledgerPublicUrl?: string
  requestHeaders: Record<string, string>
  subscriptionSecrets?: SubscriptionSecretStore | null
}

/** An app a version declares, before it is resolved for a team. */
export type AgentStoreDeclaredApp = { catalogueKey: string; name: string }

/**
 * Everything the store's services need that lives in the API, wired once at
 * route registration and passed down. Each function takes the actor it acts
 * for and keeps nothing between calls, so any instance answers alike.
 */
export type AgentStoreDeps = AgentStoreAuthorityDeps & {
  files: FileService
  knowledge: KnowledgeProvider
  /**
   * The agent's two instruction documents, read as the actor through the clone
   * route's seam (the space and each version's disclosure basis). Throws
   * `AGENT_STORE_NOT_PUBLISHABLE` (`not_yours_to_edit`) when the actor may not
   * read them.
   */
  readAgentCore: (
    actor: AuthorizedActionContext,
    agentId: string,
  ) => Promise<{ identity: string; workingRules: string }>
  /**
   * Of these memories, the ones the actor may read: their audience and every
   * private conversation they were learned in lie in the places the actor may
   * open (the one memory gate, `resolveMemoryReadableScopeKeys`).
   */
  readableMemoryIds: (
    actor: AuthorizedActionContext,
    agentId: string,
    thoughtIds: readonly string[],
  ) => Promise<ReadonlySet<string>>
  /** Declared apps resolved for the actor's selected team through the App Store's own reads. */
  resolveAppNeeds: (
    actor: AuthorizedActionContext,
    apps: readonly AgentStoreDeclaredApp[],
  ) => Promise<AgentListingAppNeed[]>
  modelCatalogue: (actor: AuthorizedActionContext) => Promise<AgentStoreModelCatalogueAccess>
  /** Whether this deployment signs Ledger calls: a schedule then needs the session's UOA identity. */
  ledgerSigningConfigured: boolean
}

/**
 * What reading the catalogue and hiring from it need: everything but the two
 * publisher-side reads. The worker's store tools supply exactly this, so a
 * hire from conversation never has to pretend it can read a source agent.
 */
export type AgentStoreCatalogueDeps = Omit<AgentStoreDeps, 'readAgentCore' | 'readableMemoryIds'>

/** The agent fields publishability depends on — what the agent is, never who asks. */
export type AgentPublishabilityRow = {
  executionMode: string
  localInferenceBindingId: string | null
  parentAgentId: string | null
  provider: string | null
  systemManaged: boolean
}

export type AgentPublishability =
  | { publishable: true }
  | { publishable: false; reason: AgentStoreNotPublishableReason }

/** The provider a local Ollama binding writes; such an agent runs on one person's machine. */
const LOCAL_MODEL_PROVIDER = 'local/ollama'

/**
 * Whether anybody could publish this agent. A built-in agent is the
 * deployment's, a helper is another agent's, an external product agent runs
 * elsewhere, and a local model is one machine's: none of them is a copyable
 * thing. `not_yours_to_edit` is about the person, so it is decided by
 * `resolveAgentPublishAuthority`, never here.
 */
export const resolveAgentPublishability = (agent: AgentPublishabilityRow): AgentPublishability => {
  if (agent.systemManaged) return { publishable: false, reason: 'built_in' }
  if (agent.parentAgentId !== null) return { publishable: false, reason: 'helper' }
  if (agent.executionMode !== 'inference') return { publishable: false, reason: 'external_product' }
  if (agent.localInferenceBindingId !== null || agent.provider === LOCAL_MODEL_PROVIDER) {
    return { publishable: false, reason: 'local_model' }
  }
  return { publishable: true }
}

/**
 * The audiences an actor may publish to, narrowest first. Public takes an
 * organisation owner or admin: the people who answer for the organisation
 * decide what leaves it.
 */
export const publishAudiencesFor = (actor: AuthorizedActionContext): AgentStoreAudience[] =>
  isAdminActor(actor) ? ['team', 'organization', 'global'] : ['team', 'organization']

const PUBLISH_AGENT_SELECT = {
  executionMode: true,
  id: true,
  localInferenceBindingId: true,
  name: true,
  organizationId: true,
  ownerUserId: true,
  parentAgentId: true,
  provider: true,
  role: true,
  systemManaged: true,
  teamId: true,
  visibility: true,
} satisfies Prisma.AgentSelect

export type AgentStoreSourceAgent = Prisma.AgentGetPayload<{ select: typeof PUBLISH_AGENT_SELECT }>

export type AgentPublishAuthority = {
  agent: AgentStoreSourceAgent
  audiences: AgentStoreAudience[]
}

const editActorOf = (actor: AuthorizedActionContext, teamId: string): AgentEditActor => ({
  organizationId: actor.tenant.organizationId,
  teamId,
  userId: actor.actor.actorId,
  ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
})

const agentNotFound = (): AgentStoreError =>
  new AgentStoreError(AGENT_STORE_AGENT_NOT_FOUND, 'Agent not found')

const notPublishable = (reason: AgentStoreNotPublishableReason): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_NOT_PUBLISHABLE', 'This agent cannot be published for hire.', { reason })

/**
 * "May publish it": the agent is in the selected team and organisation and
 * reachable by the actor, is publishable, and the actor may edit it and read
 * its Documents home. An agent the actor cannot reach answers 404 — another
 * person's private agent, or a team agent they cannot see, must read as a
 * missing one, never as a refusal that confirms it exists. So does a built-in
 * agent: the agent read never reaches one. A reachable agent that cannot be
 * published is `AGENT_STORE_NOT_PUBLISHABLE`, its reason in `details`.
 */
export const resolveAgentPublishAuthority = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<AgentPublishAuthority> => {
  if (actor.actor.actorType !== 'user') throw agentNotFound()
  const teamId = selectedTeamIdOf(actor.tenant)
  const agent = await prisma.agent.findFirst({
    where: {
      AND: [
        agentInTeamWhere(teamId),
        { deletedAt: null, id: agentId, organizationId: actor.tenant.organizationId },
      ],
    },
    select: PUBLISH_AGENT_SELECT,
  })
  if (!agent) throw agentNotFound()
  // One live proof for both questions below, taken from the request's own
  // admitted authority: a read rebuilt from the session's identity fields has
  // no assurance resolver, so in a UOA organisation it refused every publisher.
  const entitlements: LiveEntitlements = await resolveOriginalActorEntitlements(prisma, actor)
  if (!(await isAgentAccessibleToActor(prisma, actor, agent.id, entitlements))) throw agentNotFound()
  const publishability = resolveAgentPublishability(agent)
  if (!publishability.publishable) throw notPublishable(publishability.reason)
  const edit = await resolveAgentEditAuthority(prisma, editActorOf(actor, teamId), agent, entitlements)
  if (!edit.canEdit) throw notPublishable('not_yours_to_edit')
  if (!(await deps.canReadAgentDocumentsHome(actor, agent.id))) throw notPublishable('not_yours_to_edit')
  return { agent, audiences: publishAudiencesFor(actor) }
}

/**
 * Whether the actor may create an agent in their selected team — the gate
 * `POST /api/agents` has: a person's session in a real team. Adding a listing
 * is creating an agent, so it takes no more and no less.
 */
export const mayCreateAgentsInSelectedTeam = (actor: AuthorizedActionContext): boolean =>
  actor.actor.actorType === 'user' && isSelectedTeam(actor.tenant.teamId)

/**
 * `User.superAdmin`, re-read on every call: a reviewer's standing is a flag on
 * the person, never an organisation role, a setting or a grant (invariant 8).
 */
export const isAgentStoreReviewer = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext,
): Promise<boolean> => {
  if (actor.actor.actorType !== 'user') return false
  const user = await prisma.user.findUnique({ select: { superAdmin: true }, where: { id: actor.actor.actorId } })
  return user?.superAdmin === true
}

/** The listing fields its management depends on. */
export type AgentStoreManagedListing = {
  audience: AgentStoreAudience | null
  createdByUserId: string
  organizationId: string
  sourceAgentId: string | null
  teamId: string
}

export type AgentListingManageAuthority = {
  /** May read and change the listing's drafts, publish its versions and see its Manage tab. */
  manages: boolean
  canWithdraw: boolean
  /** The source agent still exists in the listing's team; when it does not, no further version can be made. */
  sourceAgentAlive: boolean
}

const MANAGE_AGENT_SELECT = {
  id: true,
  organizationId: true,
  ownerUserId: true,
  systemManaged: true,
  visibility: true,
} satisfies Prisma.AgentSelect

/**
 * "Manages the listing", resolved live: the actor may edit the source agent
 * and read its Documents home; or the source agent is gone and the actor
 * created the listing or is an owner or admin of the publishing organisation.
 * Either way only with the listing's own team selected — a draft and a
 * manager's view are that team's content.
 *
 * Withdrawing also admits an owner or admin of the publishing organisation:
 * in the listing's team for any listing, and from any of its teams for an
 * organisation or public listing, which is not team content.
 */
export const resolveListingManageAuthority = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  listing: AgentStoreManagedListing,
): Promise<AgentListingManageAuthority> => {
  const sourceAgent = listing.sourceAgentId === null
    ? null
    : await prisma.agent.findFirst({
      where: {
        AND: [
          agentInTeamWhere(listing.teamId),
          { deletedAt: null, id: listing.sourceAgentId, organizationId: listing.organizationId },
        ],
      },
      select: MANAGE_AGENT_SELECT,
    })
  const sourceAgentAlive = sourceAgent !== null
  const inPublishingOrganization = actor.actor.actorType === 'user'
    && actor.tenant.organizationId === listing.organizationId
  const isPublishingAdmin = inPublishingOrganization && isAdminActor(actor)
  const inListingTeam = inPublishingOrganization && selectedTeamIdOf(actor.tenant) === listing.teamId
  const manages = inListingTeam && (sourceAgent === null
    ? listing.createdByUserId === actor.actor.actorId || isPublishingAdmin
    : (await resolveAgentEditAuthority(prisma, editActorOf(actor, listing.teamId), sourceAgent)).canEdit
      && await deps.canReadAgentDocumentsHome(actor, sourceAgent.id))
  const beyondTeam = listing.audience === 'organization' || listing.audience === 'global'
  const canWithdraw = manages || (isPublishingAdmin && (inListingTeam || beyondTeam))
  return { canWithdraw, manages, sourceAgentAlive }
}
