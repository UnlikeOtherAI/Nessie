import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createFileService, getStorage } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { agentStoreFindingId, preparedTextDigest, type AgentStoreDeps } from '@nessie/team-admin'
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify'

import { sendApiError } from '../src/lib/api.js'
import { registerAgentStoreRoutes } from '../src/routes/agent-store.js'
import { registerAgentStorePublishRoutes } from '../src/routes/agent-store-publish.js'
import { registerAgentStoreReviewRoutes } from '../src/routes/agent-store-review.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * The Agent Store's routes over a real database: two organisations, the
 * people who stand in them, a steward agent, and a listing at each audience
 * whose published items still hold the kind of thing no reader may get back —
 * an original text, a judge's reason — so every read is shown not to select
 * it. `as` switches the person a request stands as.
 */

export type StorePerson = 'owner' | 'admin' | 'orgOwner' | 'sibling' | 'stranger' | 'reviewer'

const SNAPSHOT = {
  apps: [], avatarBackgroundColor: null, effort: 'medium', grants: [],
  model: { displayName: 'deepseek-v4-flash', model: 'deepseek-v4-flash', provider: 'deepseek' },
  todosEnabled: false, tools: [], voiceName: null, worksWithTeam: false,
}

export const ORIGINAL_TEXT = 'Ask Jana Novak at Acme before refunding.'
export const JUDGE_REASON = 'The judge said this overrides the agent.'

const createTeam = async (prisma: PrismaClient, organizationId: string, name: string) => {
  const anchor = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
  const team = await prisma.team.create({ data: { name, projectId: anchor.id } })
  await prisma.project.update({ data: { teamId: team.id }, where: { id: anchor.id } })
  return team
}

export const createAgentStoreRouteHarness = async (prisma: PrismaClient, options: {
  prepareActor?: (actor: AuthorizedActionContext) => Promise<AuthorizedActionContext>
  preparedText?: string
  thoughtService?: RouteDeps['thoughtService']
} = {}) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `store-routes-${suffix}` } })
  const otherOrganization = await prisma.organization.create({ data: { name: `store-routes-other-${suffix}` } })
  const teamA = await createTeam(prisma, organization.id, `A ${suffix}`)
  const teamB = await createTeam(prisma, organization.id, `B ${suffix}`)
  const otherTeam = await createTeam(prisma, otherOrganization.id, `C ${suffix}`)
  const seat = async (person: StorePerson, organizationId: string, role: 'owner' | 'admin' | 'member', teamIds: string[]) => {
    const user = await prisma.user.create({
      data: { displayName: `Store ${person}`, email: `store-${person}-${suffix}@example.test`, superAdmin: person === 'reviewer' },
    })
    await prisma.organizationMember.create({ data: { organizationId, role, userId: user.id } })
    await prisma.teamMember.createMany({ data: teamIds.map((teamId) => ({ role, teamId, userId: user.id })) })
    return { id: user.id, organizationId, role, teamId: teamIds[0] ?? teamA.id }
  }
  const people: Record<StorePerson, Awaited<ReturnType<typeof seat>>> = {
    admin: await seat('admin', organization.id, 'admin', [teamB.id, teamA.id]),
    owner: await seat('owner', organization.id, 'member', [teamA.id]),
    orgOwner: await seat('orgOwner', organization.id, 'owner', [teamB.id, teamA.id]),
    reviewer: await seat('reviewer', otherOrganization.id, 'member', [otherTeam.id]),
    sibling: await seat('sibling', organization.id, 'member', [teamB.id]),
    stranger: await seat('stranger', otherOrganization.id, 'owner', [otherTeam.id]),
  }
  const steward = await prisma.agent.create({
    data: { name: 'Steward', organizationId: organization.id, ownerUserId: people.owner.id, teamId: teamA.id, visibility: 'team' },
  })

  const listingAt = async (audience: 'team' | 'organization' | 'global', sourceAgentId: string | null) => {
    const listing = await prisma.agentListing.create({
      data: {
        category: 'support', createdByUserId: people.owner.id, description: 'Answers refunds.', name: `Refund Desk ${audience}`,
        organizationId: organization.id, showPublisher: false, slug: `refund-desk-${audience}-${randomUUID()}`, sourceAgentId,
        summary: 'Handles refunds.', teamId: teamA.id,
      },
    })
    const version = await prisma.agentListingVersion.create({
      data: {
        audience, category: 'support', config: SNAPSHOT, counts: { checklists: 0, documents: 0, examples: 0, lessons: 0,
          procedures: 1, schedules: 0 }, createdByUserId: people.owner.id, description: 'Answers refunds.', listingId: listing.id,
        name: listing.name, number: 1, publishedAt: new Date(), role: 'Support', status: 'published', summary: 'Handles refunds.',
      },
    })
    const itemId = randomUUID()
    const text = options.preparedText ?? 'Ask the account manager before refunding.'
    const digest = preparedTextDigest(text)
    const findingId = agentStoreFindingId({ detector: 'intent.override', end: 3, itemId, preparedDigest: digest, start: 0 })
    // A published item that still holds an original and a source reference: no read may return either.
    await prisma.agentListingItem.create({
      data: {
        findings: [{ detector: 'intent.override', end: 3, id: findingId, line: 1, match: null, rationale: JUDGE_REASON, start: 0 }],
        id: itemId, kind: 'memory', memoryKind: 'procedure', position: 1, preparedDigest: digest, preparedText: text,
        sourceRef: { kind: 'memory', thoughtId: randomUUID() }, sourceText: ORIGINAL_TEXT, state: 'checked', title: 'A lesson',
        versionId: version.id,
      },
    })
    await prisma.agentListingVersion.update({
      where: { id: version.id },
      data: {
        findingDecisions: [
          {
            id: randomUUID(),
            decidedByUserId: people.owner.id,
            decidedAt: new Date().toISOString(),
            findingId,
            itemDigest: digest,
            itemId,
          },
        ],
      },
    })
    await prisma.agentListing.update({
      data: { audience, publishedVersionId: version.id, status: 'listed' }, where: { id: listing.id },
    })
    return { itemId, listing, version }
  }
  const listings = {
    everyone: await listingAt('global', null),
    organization: await listingAt('organization', null),
    team: await listingAt('team', steward.id),
  }

  let current: StorePerson = 'owner'
  let selectedTeamId: string | undefined
  const actor = (): AuthorizedActionContext => {
    const person = people[current]
    return AuthorizedActionContextSchema.parse({
      actionContext: { effectiveUserId: person.id, requestId: randomUUID() },
      actor: { actorId: person.id, actorType: 'user', roles: [person.role] },
      tenant: { organizationId: person.organizationId, teamId: selectedTeamId ?? person.teamId },
    })
  }
  const storagePath = path.join(tmpdir(), `nessie-store-routes-${suffix}`)
  const fileService = createFileService({
    maxUploadBytes: 1024 * 1024, prisma, storage: getStorage({ localPath: storagePath, provider: 'filesystem' }),
  })
  const deps = {
    fileService,
    prisma,
    requireActorContext: (request: { actorContext?: AuthorizedActionContext }) =>
      options.prepareActor ? request.actorContext ?? null : actor(),
    thoughtService: options.thoughtService,
    // The server context's own guard: the flag on the person, read live.
    requireSuperAdmin: async (context: AuthorizedActionContext, reply: FastifyReply) => {
      const user = await prisma.user.findUnique({ select: { superAdmin: true }, where: { id: context.actor.actorId } })
      if (user?.superAdmin) return true
      sendApiError(reply, 403, 'FORBIDDEN', 'Super-admin access required')
      return false
    },
  } as unknown as RouteDeps
  const store: AgentStoreDeps = {
    canReadAgentDocumentsHome: async () => true,
    files: fileService,
    knowledge: createNativeKnowledgeProvider(prisma, {
      readMarkdownAttachment: async (attachmentId, organizationId) =>
        (await fileService.openStream(attachmentId, organizationId))?.stream ?? null,
    }),
    ledgerSigningConfigured: false,
    // No Ledger key, so nothing is fetched; the deployment default answers the Medium tier.
    modelCatalogue: async () => ({
      config: { apiKey: '', baseUrl: '', modelName: 'deepseek-v4-flash', provider: 'deepseek' as const },
      requestHeaders: {},
    }),
    readAgentCore: async () => ({ identity: 'You answer refunds.', workingRules: 'Be brief.' }),
    readableMemoryIds: async (_actor, _agentId, ids) => new Set(ids),
    resolveAppNeeds: async (_actor, apps) => apps.map((app) => ({
      appSlug: null, catalogueKey: app.catalogueKey, name: app.name, state: 'unavailable' as const,
    })),
  }
  const app: FastifyInstance = Fastify()
  if (options.prepareActor) {
    const prepareActor = options.prepareActor
    app.addHook('preHandler', async request => { request.actorContext = await prepareActor(actor()) })
  }
  registerAgentStoreRoutes(app, deps, store)
  registerAgentStorePublishRoutes(app, deps, store)
  registerAgentStoreReviewRoutes(app, deps, store)
  await app.ready()

  return {
    actor,
    app,
    as: (person: StorePerson, teamId?: string) => {
      current = person
      selectedTeamId = teamId
    },
    close: async () => {
      await app.close()
      await prisma.agentListingInstall.deleteMany({ where: { organizationId: { in: [organization.id, otherOrganization.id] } } })
      await prisma.organization.deleteMany({ where: { id: { in: [otherOrganization.id, organization.id] } } })
      await prisma.user.deleteMany({ where: { id: { in: Object.values(people).map((person) => person.id) } } })
      await rm(storagePath, { force: true, recursive: true })
    },
    ids: { organizationId: organization.id, steward: steward.id, teamA: teamA.id },
    listings,
    people,
  }
}

export type AgentStoreRouteHarness = Awaited<ReturnType<typeof createAgentStoreRouteHarness>>
