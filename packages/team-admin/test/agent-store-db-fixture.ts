import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { Prisma, PrismaClient, type AgentListingAudience, type AgentListingStatus } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createFileService, getStorage } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AgentListingCounts, type AgentStoreDetector } from '@nessie/schemas'

import type { AgentStoreDeps } from '../src/agent-store/authority.js'
import {
  agentStoreFindingId,
  lineOfOffset,
  preparedTextDigest,
  type StoredAgentStoreFinding,
} from '../src/agent-store/checks/stored-findings.js'
import type { AgentSnapshotConfig } from '../src/agent-store/snapshot-config.js'

/**
 * Shared seeding for the Agent Store's database suites. Every row is the
 * suite's own (unique names, ids it created), every assertion is scoped to
 * those ids, and cleanup deletes only what it made: the database is shared
 * with every other suite running at the same time (docs/standards/testing.md
 * → "The shared database").
 */

export const dbTest = process.env.DATABASE_URL ? test : test.skip

export type MemberRole = 'owner' | 'admin' | 'member'

/** A team the way production makes one: its anchor project carries `Project.teamId`. */
export const createTeam = async (prisma: PrismaClient, organizationId: string, name: string) => {
  const anchor = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
  const team = await prisma.team.create({ data: { name, projectId: anchor.id } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  return team
}

export const createOrganization = (prisma: PrismaClient, label: string) =>
  prisma.organization.create({ data: { name: `agent-store-${label}-${randomUUID()}` } })

export const createMember = async (
  prisma: PrismaClient,
  organizationId: string,
  role: MemberRole,
  teamIds: readonly string[],
) => {
  const user = await prisma.user.create({
    data: { displayName: `Store ${role}`, email: `agent-store-${role}-${randomUUID()}@example.test` },
  })
  await prisma.organizationMember.create({ data: { organizationId, role, userId: user.id } })
  if (teamIds.length > 0) {
    await prisma.teamMember.createMany({ data: teamIds.map((teamId) => ({ role, teamId, userId: user.id })) })
  }
  return user
}

export const createListing = (prisma: PrismaClient, input: {
  audience?: AgentListingAudience | null
  category?: string
  createdByUserId: string
  description?: string
  name?: string
  organizationId: string
  role?: string
  sourceAgentId?: string | null
  status?: AgentListingStatus
  summary?: string
  teamId: string
}) => prisma.agentListing.create({
  data: {
    audience: input.audience ?? null,
    category: input.category ?? 'other',
    createdByUserId: input.createdByUserId,
    description: input.description ?? '',
    name: input.name ?? 'A listing',
    organizationId: input.organizationId,
    role: input.role ?? '',
    slug: `a-listing-${randomUUID()}`,
    sourceAgentId: input.sourceAgentId ?? null,
    status: input.status ?? 'draft',
    summary: input.summary ?? '',
    teamId: input.teamId,
  },
})

export const createVersion = (prisma: PrismaClient, input: {
  category?: string
  createdByUserId: string
  listingId: string
  number: number
  status: 'preparing' | 'failed' | 'draft' | 'in_review' | 'changes_requested'
    | 'published' | 'superseded' | 'rejected' | 'discarded'
}) => prisma.agentListingVersion.create({
  data: {
    audience: 'team',
    category: input.category ?? 'other',
    config: {},
    counts: {},
    createdByUserId: input.createdByUserId,
    description: 'Description',
    listingId: input.listingId,
    name: 'A listing',
    number: input.number,
    role: '',
    status: input.status,
    summary: 'Summary',
  },
})

/**
 * The refusal names the constraint, in whichever words Prisma carried the
 * database's answer. A unique violation is sometimes reported by its columns
 * rather than its index; `columns` accepts exactly that form, and only that.
 */
export const failsOn = (constraint: string, columns?: readonly string[]) => (error: unknown): boolean => {
  if (!(error instanceof Error)) return false
  const { code, meta } = error as Error & { code?: string; meta?: { target?: unknown } }
  if (`${error.message} ${JSON.stringify(meta ?? null)}`.includes(constraint)) return true
  return columns !== undefined && code === 'P2002' && JSON.stringify(meta?.target) === JSON.stringify(columns)
}

// ─── Prepared versions and their items (wave 1b-A) ──────────────────────────

/** A valid `AgentSnapshotConfig` with nothing a test does not name. */
export const snapshotConfig = (overrides: Partial<AgentSnapshotConfig> = {}): AgentSnapshotConfig => ({
  apps: [],
  avatarBackgroundColor: null,
  effort: 'medium',
  grants: [],
  model: { displayName: 'deepseek-v4-flash', model: 'deepseek-v4-flash', provider: 'deepseek', tier: 'medium' },
  todosEnabled: false,
  tools: [],
  voiceName: null,
  worksWithTeam: false,
  ...overrides,
})

export const ZERO_COUNTS: AgentListingCounts = {
  checklists: 0, documents: 0, examples: 0, lessons: 0, procedures: 0, schedules: 0,
}

/** A version with the words, configuration and counts a real draft carries. */
export const createPreparedVersion = (prisma: PrismaClient, input: {
  audience?: AgentListingAudience
  config?: AgentSnapshotConfig
  counts?: AgentListingCounts
  createdByUserId: string
  listingId: string
  name?: string
  number: number
  publishedAt?: Date | null
  selection?: Prisma.InputJsonValue
  status: 'preparing' | 'failed' | 'draft' | 'in_review' | 'changes_requested'
    | 'published' | 'superseded' | 'rejected' | 'discarded'
  submittedAt?: Date | null
  submittedByUserId?: string | null
}) => prisma.agentListingVersion.create({
  data: {
    audience: input.audience ?? 'team',
    category: 'support',
    config: (input.config ?? snapshotConfig()) as Prisma.InputJsonValue,
    counts: (input.counts ?? ZERO_COUNTS) as Prisma.InputJsonValue,
    createdByUserId: input.createdByUserId,
    description: 'Answers refund questions and files them.',
    listingId: input.listingId,
    name: input.name ?? 'Refund Desk',
    number: input.number,
    publishedAt: input.publishedAt ?? (input.status === 'published' || input.status === 'superseded' ? new Date() : null),
    role: 'Support agent',
    ...(input.selection === undefined ? {} : { selection: input.selection }),
    status: input.status,
    submittedAt: input.submittedAt ?? null,
    submittedByUserId: input.submittedByUserId ?? null,
    summary: 'Handles refunds.',
  },
})

export type FindingSeed = {
  detector: AgentStoreDetector
  end: number
  match?: string | null
  rationale?: string | null
  start: number
}

/** One item with its prepared text, digest and stored findings, ids derived the way the checks derive them. */
export const createPreparedItem = async (prisma: PrismaClient, input: {
  documentRole?: string
  findings?: readonly FindingSeed[]
  included?: boolean
  kind: 'listing' | 'identity' | 'working_rules' | 'document' | 'memory' | 'checklist' | 'schedule'
  memoryKind?: string
  position: number
  sourceText?: string | null
  state?: 'pending' | 'checking' | 'checked' | 'unprepared'
  structure?: Prisma.InputJsonValue
  text: string
  title?: string
  versionId: string
}) => {
  const id = randomUUID()
  const digest = preparedTextDigest(input.text)
  const findings: StoredAgentStoreFinding[] = (input.findings ?? []).map((finding) => ({
    detector: finding.detector,
    end: finding.end,
    id: agentStoreFindingId({ detector: finding.detector, end: finding.end, itemId: id, preparedDigest: digest, start: finding.start }),
    line: lineOfOffset(input.text, finding.start),
    match: finding.match ?? null,
    rationale: finding.rationale ?? null,
    start: finding.start,
  }))
  return prisma.agentListingItem.create({
    data: {
      documentRole: input.documentRole ?? (input.kind === 'document' ? 'procedure' : null),
      findings: findings as unknown as Prisma.InputJsonValue,
      id,
      included: input.included ?? true,
      kind: input.kind,
      memoryKind: input.memoryKind ?? (input.kind === 'memory' ? 'procedure' : null),
      position: input.position,
      preparedDigest: digest,
      preparedText: input.text,
      sourceRef: input.sourceText ? { kind: 'test' } : Prisma.DbNull,
      sourceText: input.sourceText ?? null,
      state: input.state ?? 'checked',
      ...(input.structure === undefined ? {} : { structure: input.structure }),
      title: input.title ?? `${input.kind} ${input.position}`,
      versionId: input.versionId,
    },
  })
}

/** The four items every version has: its listing words and the two instruction documents. */
export const createCoreItems = async (prisma: PrismaClient, versionId: string, options: { sourceText?: boolean } = {}) => [
  await createPreparedItem(prisma, { kind: 'listing', position: 0, text: '# Refund Desk\nSupport agent\n\nHandles refunds.',
    title: 'Refund Desk', versionId }),
  await createPreparedItem(prisma, { kind: 'identity', position: 1, text: 'You answer refund questions.',
    sourceText: options.sourceText ? 'You answer Acme refund questions.' : null, title: 'AGENTS.md', versionId }),
  await createPreparedItem(prisma, { kind: 'working_rules', position: 2, text: 'Be brief and kind.',
    sourceText: options.sourceText ? 'Be brief and kind to Acme.' : null, title: 'personality.md', versionId }),
]

/** A listing at an audience with its published version and core items: what the store shows. */
export const createPublishedListing = async (prisma: PrismaClient, input: {
  audience: AgentListingAudience
  createdByUserId: string
  installCount?: number
  name?: string
  organizationId: string
  showPublisher?: boolean
  sourceAgentId?: string | null
  teamId: string
}) => {
  const listing = await createListing(prisma, {
    category: 'support',
    createdByUserId: input.createdByUserId,
    name: input.name ?? 'Refund Desk',
    organizationId: input.organizationId,
    sourceAgentId: input.sourceAgentId ?? null,
    summary: 'Handles refunds.',
    teamId: input.teamId,
  })
  const version = await createPreparedVersion(prisma, {
    audience: input.audience, createdByUserId: input.createdByUserId, listingId: listing.id, number: 1, status: 'published',
  })
  const items = await createCoreItems(prisma, version.id)
  await prisma.agentListing.update({
    data: {
      audience: input.audience,
      installCount: input.installCount ?? 0,
      publishedVersionId: version.id,
      showPublisher: input.showPublisher ?? false,
      status: 'listed',
    },
    where: { id: listing.id },
  })
  return { items, listing: { ...listing, audience: input.audience }, version }
}

/**
 * One organisation with two teams, its owner-to-be of an agent (a member), an
 * admin and a colleague who sees the agent working in a public room of team A,
 * plus a second organisation. Agents: the steward the owner may publish, a
 * private one, a built-in one, a helper and a locally bound one.
 */
export const seedPublisher = async (prisma: PrismaClient, label: string) => {
  const organization = await createOrganization(prisma, label)
  const otherOrganization = await createOrganization(prisma, `${label}-other`)
  const teamA = await createTeam(prisma, organization.id, `Team A ${randomUUID()}`)
  const teamB = await createTeam(prisma, organization.id, `Team B ${randomUUID()}`)
  const otherTeam = await createTeam(prisma, otherOrganization.id, `Other ${randomUUID()}`)
  const owner = await createMember(prisma, organization.id, 'member', [teamA.id, teamB.id])
  const admin = await createMember(prisma, organization.id, 'admin', [teamA.id, teamB.id])
  const colleague = await createMember(prisma, organization.id, 'member', [teamA.id])
  const stranger = await createMember(prisma, otherOrganization.id, 'owner', [otherTeam.id])
  const project = await prisma.project.create({
    data: { name: `${label} work`, organizationId: organization.id, teamId: teamA.id, visibility: 'public' },
  })
  const room = await prisma.channel.create({
    data: {
      label: `${label}-room`, organizationId: organization.id, projectId: project.id, slug: `${label}-room-${randomUUID()}`,
      teamId: teamA.id, visibility: 'public',
    },
  })
  const agent = (name: string, extra: Record<string, unknown> = {}) => prisma.agent.create({
    data: { name, organizationId: organization.id, ownerUserId: owner.id, role: 'Support agent', teamId: teamA.id,
      visibility: 'team', ...extra },
  })
  const steward = await agent('Steward')
  await prisma.agentBinding.create({ data: { agentId: steward.id, channelId: room.id } })
  const agents = {
    builtIn: await agent('Built in', { ownerUserId: null, systemManaged: true }),
    helper: await agent('Helper', { parentAgentId: steward.id }),
    local: await agent('Local', { provider: 'local/ollama' }),
    private: await agent('Private', { visibility: 'private' }),
    steward,
  }
  const actor = (userId: string, role: MemberRole, teamId: string, organizationId = organization.id) =>
    AuthorizedActionContextSchema.parse({
      actionContext: { requestId: randomUUID() },
      actor: { actorId: userId, actorType: 'user', roles: [role] },
      tenant: { organizationId, teamId },
    })
  const users = [owner.id, admin.id, colleague.id, stranger.id]
  return { actor, admin, agents, colleague, organization, otherOrganization, otherTeam, owner, project, room, stranger,
    teamA, teamB, users }
}

export type PublisherSeed = Awaited<ReturnType<typeof seedPublisher>>

/**
 * Runs a suite body on its own seed with local identity: this package runs its
 * files in one process, and a UOA suite configures its deployment at import.
 */
export const withPublisher = async (
  label: string,
  run: (prisma: PrismaClient, seed: PublisherSeed) => Promise<void>,
  cleanup: (prisma: PrismaClient, seed: PublisherSeed) => Promise<void> = async () => undefined,
): Promise<void> => {
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const seed = await seedPublisher(prisma, label)
  try {
    await run(prisma, seed)
  } finally {
    const versions = await prisma.agentListingVersion.findMany({
      select: { id: true }, where: { listing: { organizationId: { in: [seed.organization.id, seed.otherOrganization.id] } } },
    })
    await removePrepareJobs(prisma, versions.map((version) => version.id))
    await cleanup(prisma, seed)
    await prisma.agentListingInstall.deleteMany({
      where: { organizationId: { in: [seed.organization.id, seed.otherOrganization.id] } },
    })
    await removeTenants(prisma, [seed.otherOrganization.id, seed.organization.id], seed.users)
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  }
}

/** The store's API-side dependencies, as a suite needs them: a real file service, the native knowledge provider. */
export const agentStoreTestDeps = (prisma: PrismaClient, overrides: Partial<AgentStoreDeps> = {}) => {
  const storagePath = path.join(tmpdir(), `nessie-agent-store-${randomUUID()}`)
  const files = createFileService({
    maxUploadBytes: 16 * 1024 * 1024,
    prisma,
    storage: getStorage({ localPath: storagePath, provider: 'filesystem' }),
  })
  const deps: AgentStoreDeps = {
    canReadAgentDocumentsHome: async () => true,
    files,
    // Markdown pages take their body from their bytes, read through the same FileService.
    knowledge: createNativeKnowledgeProvider(prisma, {
      readMarkdownAttachment: async (attachmentId, organizationId) =>
        (await files.openStream(attachmentId, organizationId))?.stream ?? null,
    }),
    ledgerSigningConfigured: false,
    // No Ledger key, so nothing is fetched; the deployment default answers the Medium tier.
    modelCatalogue: async () => ({
      config: { apiKey: '', baseUrl: '', modelName: 'deepseek-v4-flash', provider: 'deepseek' as const },
      requestHeaders: {},
    }),
    readAgentCore: async () => ({ identity: 'You answer Acme refund questions.', workingRules: 'Be brief and kind.' }),
    readableMemoryIds: async (_actor, _agentId, ids) => new Set(ids),
    resolveAppNeeds: async (_actor, apps) => apps.map((app) => ({
      appSlug: null, catalogueKey: app.catalogueKey, name: app.name, state: 'unavailable' as const,
    })),
    ...overrides,
  }
  return { cleanup: () => rm(storagePath, { force: true, recursive: true }), deps }
}

/** A Ledger that lists exactly these models, for `assertAgentModelSelection`. */
export const startLedgerStub = async (models: ReadonlyArray<{ model: string; provider: string }>) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({
      data: models.map((entry) => ({
        endpoints: ['chat/completions'], id: entry.model, kind: 'service', service: { id: entry.provider, name: entry.provider },
      })),
    }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    // The deployment default answers the Medium tier under the default residency.
    access: {
      config: { apiKey: 'test-ledger-key', baseUrl: `${url}/v1`, modelName: 'deepseek-v4-flash',
        provider: 'deepseek' as const },
      ledgerPublicUrl: url,
      requestHeaders: {},
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** The prepare jobs a suite's versions enqueued: they belong to its seed and go with it. */
export const removePrepareJobs = (prisma: PrismaClient, versionIds: readonly string[]) =>
  prisma.queueJob.deleteMany({
    where: { OR: versionIds.map((versionId) => ({ payload: { equals: versionId, path: ['versionId'] } })), topic: 'agent_store.prepare' },
  })

/**
 * Removes organisations in the order given, then the users. An organisation
 * whose team added another organisation's listing goes first: an install keeps
 * its listing as history, so the publisher cannot be deleted under it.
 */
export const removeTenants = async (
  prisma: PrismaClient,
  organizationIds: readonly string[],
  userIds: readonly string[],
): Promise<void> => {
  for (const id of organizationIds) await prisma.organization.deleteMany({ where: { id } })
  await prisma.user.deleteMany({ where: { id: { in: [...userIds] } } })
}
