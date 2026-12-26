import {
  allKnowledgePageVersionsReadable, canReadKnowledgePageVersion, canReadSpace, canWriteSpace,
  createNativeKnowledgeProvider, filterReadableKnowledgePages, isSpaceInViewerTeam, loadSpaceViewer,
  pageAncestorPaths, readableKnowledgePage, readablePageTree, viewerHoldsPageShare,
  type KnowledgePageRecord, type KnowledgePageVersionRecord, type KnowledgeProvider, type KnowledgeSpaceRecord,
  type SpaceViewer, type SpaceViewerPrincipal,
} from '@nessie/knowledge'
import { listVisibleAgentIdsForUser } from '@nessie/db'
import { resolveDisclosureViewer, resolveLiveEntitlements, type LiveEntitlements, type DisclosureViewer } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import type { ServerContext } from '../lib/server-context.js'
import { enterKnowledgeInferenceActorContext } from './knowledge-inference-origin.js'
import { apiKnowledgeProviderOptions, type KnowledgeProviderDeps } from './knowledge-provider-options.js'
import { requestAdmissionFactsOf } from './request-admission-cache.js'
import { requestUoaReadOf } from './request-uoa-read.js'

export type KnowledgeReaderDeps = KnowledgeProviderDeps & Pick<ServerContext, 'prisma' | 'uoaReadDeps'> & {
  knowledgeProvider?: KnowledgeProvider
  // Tests may supply these exact runtime seams to verify request-local proof
  // reuse without performing a live UOA request.
  resolveDisclosureViewer?: typeof resolveDisclosureViewer
  resolveLiveEntitlements?: typeof resolveLiveEntitlements
}

type PageSpaceDecision =
  | { space: KnowledgeSpaceRecord }
  | { denied: 'KNOWLEDGE_SPACE_NOT_FOUND' | 'KNOWLEDGE_PAGE_NOT_FOUND' | 'NOT_A_SPACE_MEMBER'
    | 'WRITE_NOT_PERMITTED' | 'VERSION_SOURCE_RESTRICTED' }

export const createKnowledgeReader = (deps: KnowledgeReaderDeps) => {
  const { prisma } = deps
  const resolveLive = deps.resolveLiveEntitlements ?? resolveLiveEntitlements
  const resolveViewer = deps.resolveDisclosureViewer ?? resolveDisclosureViewer
  const provider = deps.knowledgeProvider ?? createNativeKnowledgeProvider(prisma, apiKnowledgeProviderOptions(deps))

  // Build the live organization proof once, then reuse it for the document
  // basis and ordinary space entitlement. UOA remains the authority for both.
  const buildViewer = async (actorContext: AuthorizedActionContext,
    prepared?: LiveEntitlements): Promise<SpaceViewer> => {
    enterKnowledgeInferenceActorContext(actorContext)
    const { actorType, actorId } = actorContext.actor
    const principal: SpaceViewerPrincipal =
      actorType === 'user' || actorType === 'agent'
        ? { actorType, actorId }
        : { actorType: 'service', actorId }
    // The selected team bounds every space this viewer reads or writes.
    const teamId = actorContext.tenant.teamId ?? null
    if (actorType === 'service') {
      return loadSpaceViewer(prisma, actorContext.tenant.organizationId, principal, { teamId })
    }
    const userId = actorContext.actionContext.effectiveUserId
      ?? (actorType === 'user' ? actorId : null)
    const admitted = requestAdmissionFactsOf(actorContext)
    const admittedMatches = Boolean(
      admitted
      && userId
      && admitted.organizationId === actorContext.tenant.organizationId
      && admitted.teamId === teamId
      && admitted.userId === userId,
    )
    const viewerIsGuest = admittedMatches ? admitted!.isGuest : undefined
    const localOrganizationRole = admittedMatches && !admitted!.externalOrgId
      ? (admitted!.localRole ?? null)
      : undefined
    const liveEntitlements = userId
      ? prepared ?? await resolveLive(prisma, {
          organizationId: actorContext.tenant.organizationId,
          userId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          uoaReadScope: requestUoaReadOf(actorContext),
          ...(admittedMatches && !admitted!.externalOrgId
            ? {
                prefetched: {
                  organization: { externalOrgId: null },
                  principal: { uoaSub: null },
                  localActiveMember: true,
                },
              }
            : {}),
        }, deps.uoaReadDeps)
      : undefined
    const canPreloadVisibleAgents = Boolean(
      userId
      && teamId
      && liveEntitlements
      && liveEntitlements.kind !== 'denied'
      && typeof prisma.agent?.findMany === 'function',
    )
    const uoa = liveEntitlements?.kind === 'uoa'
    const resolvedRole = uoa ? liveEntitlements.organizationRole : localOrganizationRole
    // The disclosure viewer also reads agents bound to nothing when an administrator who is no
    // guest asks. A paired credential arrives without the admission facts that settle that, so
    // it reads its own list; the shorter one would hide documents the same person's session shows.
    const disclosureReadsSameAgents = viewerIsGuest === true
      || (viewerIsGuest === false && resolvedRole !== undefined && !isAdminRole(resolvedRole))
    // Share one visible-agent promise across `loadSpaceViewer` and `resolveViewer`
    // without blocking the parallel wave that resolves projects, channels, and spaces.
    const preloadedSpaceAgents = canPreloadVisibleAgents
      ? listVisibleAgentIdsForUser(prisma, {
          organizationId: actorContext.tenant.organizationId,
          teamId,
          userId: userId!,
          ...(uoa ? { uoaMembershipVerified: true } : {}),
          ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
        }, false)
      : undefined
    const preloadedDisclosureAgents = preloadedSpaceAgents && disclosureReadsSameAgents
      ? preloadedSpaceAgents
      : undefined
    const [disclosureViewer, viewer] = await Promise.all([
      resolveViewer(
        prisma,
        actorContext.tenant.organizationId,
        userId,
        {
          sourceActor: actorContext,
          ...(actorType === 'agent' ? { agentId: actorId } : {}),
          ...(liveEntitlements ? { liveEntitlements } : {
            uoaIdentity: actorContext.actionContext.uoaIdentity,
          }),
          teamId,
          ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
          ...(localOrganizationRole !== undefined ? { localOrganizationRole } : {}),
          ...(preloadedDisclosureAgents !== undefined ? { preloadedVisibleAgentIds: preloadedDisclosureAgents } : {}),
        },
      ),
      loadSpaceViewer(
        prisma,
        actorContext.tenant.organizationId,
        principal,
        liveEntitlements
          ? {
              liveEntitlements,
              effectiveUserId: userId,
              teamId,
              ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
              ...(localOrganizationRole !== undefined ? { localOrganizationRole } : {}),
              ...(preloadedSpaceAgents !== undefined ? { preloadedVisibleAgentIds: preloadedSpaceAgents } : {}),
            }
          : { teamId },
      ),
    ])
    return { ...viewer, disclosureViewer }
  }

  const disclosureViewerFor = (viewer: SpaceViewer): DisclosureViewer | null =>
    viewer.disclosureViewer ?? null

  // The one version rule, `canReadKnowledgePageVersion`, asked of this
  // viewer: a viewer assembled without a disclosure viewer reads every version.
  const canReadVersion = (
    viewer: SpaceViewer,
    version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>,
  ): boolean => canReadKnowledgePageVersion(version, disclosureViewerFor(viewer))

  const canReadPageVersionsWithViewer = async (
    page: KnowledgePageRecord,
    disclosureViewer: DisclosureViewer | null,
  ): Promise<boolean> => allKnowledgePageVersionsReadable(provider, page, disclosureViewer)

  const canReadPageVersion = async (
    viewer: SpaceViewer,
    page: KnowledgePageRecord,
  ): Promise<boolean> => canReadPageVersionsWithViewer(page, disclosureViewerFor(viewer))

  // The person-to-person share arm of the two access modes, and the only place
  // a `KnowledgePageShare` ever widens anything. `viewerHoldsPageShare` carries
  // the preconditions; a caller that needs the owner's own authority asks
  // `requirePageOwnerWrite` instead.
  const pageShareAllows = (
    actorContext: AuthorizedActionContext,
    page: KnowledgePageRecord,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
  ): Promise<boolean> => viewerHoldsPageShare(prisma, {
    organizationId: actorContext.tenant.organizationId,
    actorType: actorContext.actor.actorType,
    page,
    viewer,
    minimum: mode === 'read' ? 'view' : 'edit',
  })

  // Enforces access on the space a page belongs to, plus the page-level share
  // arm for a person the owner shared this page (or an ancestor folder) with.
  const resolvePageSpace = async (
    actorContext: AuthorizedActionContext,
    page: KnowledgePageRecord,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
    publishedProjection = false,
  ): Promise<PageSpaceDecision> => {
    const space = await provider.getSpace(actorContext.tenant.organizationId, page.spaceId)
    if (!space) return { denied: 'KNOWLEDGE_SPACE_NOT_FOUND' }
    // A page of another team answers exactly as a missing page does, before
    // any share is consulted.
    if (!isSpaceInViewerTeam(space, viewer)) return { denied: 'KNOWLEDGE_PAGE_NOT_FOUND' }
    const spaceAllows = mode === 'read' ? canReadSpace(space, viewer) : canWriteSpace(space, viewer)
    if (!spaceAllows && !(await pageShareAllows(actorContext, page, viewer, mode))) {
      return { denied: mode === 'read' ? 'NOT_A_SPACE_MEMBER' : 'WRITE_NOT_PERMITTED' }
    }

    // Unversioned page metadata and annotations inherit every retained
    // version's source boundary. Letting an editor alter such a page without
    // reading its history would create a disclosure bypass. A share never
    // reaches past it: the basis check runs for a grantee exactly as it does
    // for a member, which is why an `edit` grant cannot open a version the
    // recipient could not already have been shown.
    if (await canReadPageVersion(viewer, page)) return { space }
    if (mode === 'read' && publishedProjection
      && await readableKnowledgePage(provider, page, disclosureViewerFor(viewer))) return { space }
    return { denied: 'VERSION_SOURCE_RESTRICTED' }
  }

  const filterReadablePages = async (
    viewer: SpaceViewer,
    pages: readonly KnowledgePageRecord[],
    publishedProjection = false,
  ): Promise<KnowledgePageRecord[]> => {
    const readable = await filterReadableKnowledgePages(
      provider, pages, disclosureViewerFor(viewer), publishedProjection,
    )
    return readablePageTree(readable)
  }

  const projectPageParent = async (page: KnowledgePageRecord, space: KnowledgeSpaceRecord, viewer: SpaceViewer) => {
    if (!page.parentPageId || canReadSpace(space, viewer)) return page
    const paths = await pageAncestorPaths(prisma, { organizationId: page.organizationId, pageIds: [page.id], viewer })
    return { ...page, parentPageId: paths.get(page.id)?.at(-1)?.id ?? null }
  }

  return {
    provider, buildViewer, buildDisclosureViewer: disclosureViewerFor,
    canReadVersion, canReadPageVersion, canReadPageVersionsWithViewer,
    pageShareAllows, resolvePageSpace, filterReadablePages, projectPageParent,
    readablePage: (viewer: SpaceViewer, page: KnowledgePageRecord) =>
      readableKnowledgePage(provider, page, disclosureViewerFor(viewer)),
  }
}

/** The subset shared by document search and paired tools. */
export type KnowledgeAccess = Pick<ReturnType<typeof createKnowledgeReader>,
  'provider' | 'buildViewer' | 'buildDisclosureViewer' | 'canReadVersion' | 'filterReadablePages'>
