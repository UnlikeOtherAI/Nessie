import { recordParkedChatAdmission } from './agent-card-waiting-fixture.js'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { McpToolDescriptor } from '@nessie/mcp-client'
import { createPgSecretStore } from '@nessie/mcp-manage'
import { captureRunAuthorityOrigin } from '@nessie/db'
import type { DeepCrmMcpIdentityService } from '@nessie/runtime'
import { captureActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { DEEPCRM_CATALOG_ID } from '@nessie/schemas'
import type { RouteDeps } from '../src/routes/types.js'
import type { DeepCrmFreshList, DeepCrmProbeFn, DeepCrmProbeInput } from '../src/services/deepcrm-sync.js'
import { createDeepCrmAuthorityFixture } from './deepcrm-authority-fixture.js'

/**
 * A real organisation bound to UOA with two teams, three people and two
 * agents, for the PostgreSQL suites of DeepCRM's agent tools
 * (docs/plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md,
 * cases 14–20). DeepCRM itself cannot be reached from a test: every route
 * takes its probe as a seam, and these fixtures answer for it.
 */

export const dbTest = process.env.DATABASE_URL ? test : test.skip

/** A public address: the SSRF guard accepts it without a DNS lookup. */
export const DEEPCRM_TEST_URL = 'https://8.8.8.8/mcp'
export const ORIGIN = 'https://app.example.test'

export const SCHEMA_GROUP = { id: 'schema', label: 'Schema', order: 1 }
export const RECORDS_GROUP = { id: 'records', label: 'Records', order: 2 }
export const QUALITY_GROUP = { id: 'search-quality', label: 'Search, quality and merge', order: 6 }

export const deepCrmTool = (
  name: string,
  group: { id: string; label: string; order: number } | null,
  access: 'standard' | 'explicit' | null,
  description = `DeepCRM's ${name}.`,
): McpToolDescriptor => ({
  name,
  description,
  inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
  meta: {
    ...(group ? { 'live.deepcrm/group': group } : {}),
    ...(access ? { 'live.deepcrm/access': access } : {}),
  },
})

export const FIXTURE_TOOLS: McpToolDescriptor[] = [
  deepCrmTool('crm_schema_get', SCHEMA_GROUP, 'standard'),
  deepCrmTool('crm_record_get', RECORDS_GROUP, 'standard'),
  deepCrmTool('crm_record_delete', RECORDS_GROUP, 'explicit'),
  deepCrmTool('crm_merge_records', QUALITY_GROUP, 'explicit'),
]

export const freshList = (
  descriptors: McpToolDescriptor[] = FIXTURE_TOOLS,
  toolListEtag: string | null = 'build-1',
): DeepCrmFreshList => ({
  unchanged: false,
  toolListEtag,
  descriptors,
  guides: [{ id: 'filtering', title: 'Filtering', text: 'Filter with operators.', etag: null }],
})

/** A probe that answers from a script and records who it was asked as. */
export const scriptedProbe = (
  answer: (input: DeepCrmProbeInput) => ReturnType<DeepCrmProbeFn>,
): DeepCrmProbeFn & { calls: DeepCrmProbeInput[] } => {
  const calls: DeepCrmProbeInput[] = []
  const probe = async (input: DeepCrmProbeInput) => {
    calls.push(input)
    return answer(input)
  }
  return Object.assign(probe, { calls })
}

/** Nessie's DeepCRM caller, present so the instance counts as set up; the probes never reach it. */
export const deepCrmIdentity: DeepCrmMcpIdentityService = {
  appCredentialHeaders: () => ({ Authorization: 'Bearer dck_test' }),
  humanToolCallHeaders: async () => ({}),
  agentToolCallHeaders: async () => ({}),
  listCallHeaders: async () => ({}),
  subjectToolCallHeaders: () => ({}),
}

/** The public catalog entry `seedPublicConnectors` writes, linked to the product as a fresh seed does. */
export const ensureDeepCrmCatalog = async (prisma: PrismaClient): Promise<void> => {
  await prisma.$executeRawUnsafe(`
    INSERT INTO mcp_catalog_entries (id, organization_id, name, label, description, protocol, auth_method,
      auth_config, default_transport_config, vendor, status, visibility, created_by, created_at, updated_at)
    VALUES ($1::uuid, NULL, 'deep-crm', 'DeepCRM', 'DeepCRM', 'http', 'bearer', '{"method":"bearer"}'::jsonb,
      $2::jsonb, 'UnlikeOtherAI', 'published', 'public',
      '00000000-0000-0000-0000-000000000000'::uuid, now(), now())
    ON CONFLICT (id) DO NOTHING`,
  DEEPCRM_CATALOG_ID,
  JSON.stringify({ transport: 'http', url: DEEPCRM_TEST_URL, statelessMcp: true }))
  await prisma.integratedProduct.updateMany({
    where: { slug: 'deep-crm', mcpCatalogEntryId: null },
    data: { mcpCatalogEntryId: DEEPCRM_CATALOG_ID },
  })
}

type Person = { id: string; name: string }

export type DeepCrmSeed = {
  prisma: PrismaClient
  organizationId: string
  externalOrgId: string
  projectId: string
  teamId: string
  externalTeamId: string
  teamName: string
  otherTeamId: string
  otherExternalTeamId: string
  owner: Person
  admin: Person
  member: Person
  colleague: Person
  authority: Awaited<ReturnType<typeof createDeepCrmAuthorityFixture>>
  personalAssistantId: string
  sharedAgentId: string
  channelId: string
  cleanup: () => Promise<void>
}

export const seedDeepCrmOrganization = async (prisma = new PrismaClient()): Promise<DeepCrmSeed> => {
  await ensureDeepCrmCatalog(prisma)
  const suffix = randomUUID()
  const externalOrgId = `uoa-org-${suffix}`
  const externalTeamId = `uoa-team-${suffix}`
  const otherExternalTeamId = `uoa-other-${suffix}`
  const organization = await prisma.organization.create({ data: { name: null, externalOrgId } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Sales' } })
  const teamName = `Sales ${suffix.slice(0, 8)}`
  const team = await prisma.team.create({
    data: { projectId: project.id, name: null, externalOrgId, externalTeamId },
  })
  const otherTeam = await prisma.team.create({
    data: { projectId: project.id, name: null, externalOrgId, externalTeamId: otherExternalTeamId },
  })
  const person = async (name: string): Promise<Person> => {
    const id = randomUUID()
    const user = await prisma.user.create({
      data: { id, uoaSub: `uoa-${id}`, displayName: null, email: null },
    })
    return { id: user.id, name }
  }
  const owner = await person('Olga')
  const admin = await person('Adam')
  const member = await person('Mira')
  const colleague = await person('Marek')
  const authority = await createDeepCrmAuthorityFixture(prisma,
    { externalOrgId, externalTeamId, otherExternalTeamId, teamName }, [
    { ...owner, role: 'owner' }, { ...admin, role: 'admin' }, { ...member, role: 'member' }, { ...colleague, role: 'member' },
  ])
  const channel = await prisma.channel.create({
    data: {
      label: 'sales', organizationId: organization.id, projectId: project.id,
      slug: `sales-${suffix}`, teamId: team.id, visibility: 'public',
    },
  })
  const personalAssistant = await prisma.agent.create({
    data: {
      organizationId: organization.id, name: 'Personal Assistant', role: 'assistant',
      agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
      delegationMode: 'act_as_requesting_user',
    },
  })
  const shared = await prisma.agent.create({
    data: { organizationId: organization.id, projectId: project.id, teamId: team.id, name: 'Sales Assistant' },
  })
  await prisma.agentBinding.create({ data: { agentId: shared.id, channelId: channel.id } })
  const people = [owner.id, admin.id, member.id, colleague.id]
  return {
    prisma,
    organizationId: organization.id,
    externalOrgId,
    projectId: project.id,
    teamId: team.id,
    externalTeamId,
    teamName,
    otherTeamId: otherTeam.id,
    otherExternalTeamId,
    owner,
    admin,
    member,
    colleague,
    authority,
    personalAssistantId: personalAssistant.id,
    sharedAgentId: shared.id,
    channelId: channel.id,
    cleanup: async () => {
      await authority.close()
      await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`
      await prisma.approvalRequest.deleteMany({ where: { organizationId: organization.id } })
      await prisma.toolGrant.deleteMany({ where: { agent: { organizationId: organization.id } } })
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: people } } })
      await prisma.$disconnect()
    },
  }
}

export const withDeepCrmSeed = (name: string, body: (s: DeepCrmSeed) => Promise<void>): void => {
  dbTest(name, async () => {
    const s = await seedDeepCrmOrganization()
    try {
      await body(s)
    } finally {
      await s.cleanup()
    }
  })
}

/**
 * A signed-in person as request admission builds them: the live organisation
 * role, the live UOA team roles, and — unless `signedIn` is false — a UOA
 * identity with a credential epoch in the organisation.
 */
export const actorFor = async (
  s: DeepCrmSeed,
  person: Person,
  input: {
    orgRole: 'owner' | 'admin' | 'member'
    teamRole?: 'owner' | 'admin' | 'member'
    signedIn?: boolean
    teamId?: string
  },
): Promise<AuthorizedActionContext> => {
  const actor: AuthorizedActionContext = {
    actor: { actorId: person.id, actorType: 'user', roles: [input.orgRole] },
    tenant: { organizationId: s.organizationId, teamId: input.teamId ?? s.teamId },
    actionContext: {
      requestId: randomUUID(),
      ...(input.teamRole ? { uoaTeamRoles: { [s.externalTeamId]: input.teamRole } } : {}),
      ...(input.signedIn === false ? {} : {
        uoaIdentity: s.authority.identityFor(person.id, input.teamId === s.otherTeamId
          ? s.otherExternalTeamId : s.externalTeamId),
      }),
    },
  }
  const prepared = await s.authority.prepare(actor)
  return prepared.actorContext ?? actor // Invalid-source fixtures deliberately remain unadmitted.
}

/** A route app over the seed's database; `as` switches who is asking. */
export const routeApp = (
  s: DeepCrmSeed,
  initial: AuthorizedActionContext,
  overrides: Partial<RouteDeps> = {},
): { app: FastifyInstance; deps: RouteDeps; as: (actor: AuthorizedActionContext) => void; published: unknown[] } => {
  let actor = initial
  let admitted = initial
  const app = Fastify()
  app.addHook('preHandler', async (_request, reply) => {
    const prepared = await s.authority.prepare(actor)
    if (!prepared.actorContext) return reply.code(prepared.decision.status === 'unavailable' ? 503 : 403)
      .send({ error: { code: 'UOA_ACCESS_REVOKED', message: 'Current authority is required.' } })
    admitted = prepared.actorContext
  })
  const published: unknown[] = []
  const deps = {
    prisma: s.prisma,
    encryptionKeyRing: 'isolated-test-encryption-key',
    requireActorContext: () => admitted,
    humanAuthority: s.authority.humanAuthority,
    uoaAssuranceResolver: s.authority.deps.assuranceResolver,
    deepCrmRosterTransport: { fetchImpl: s.authority.deps.fetchImpl, resolveHost: s.authority.deps.resolveHost },
    personDisplays: s.authority.personDisplays,
    requireUserActor: () => true,
    requireOrgAdmin: (context: AuthorizedActionContext,
      reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      if ((context.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin')) return true
      reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Owner or admin access required' } })
      return false
    },
    parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: () => true,
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local', integrations: { deepCrmMcpUrl: DEEPCRM_TEST_URL } },
    ledgerIdentity: null,
    deepCrmMcpIdentity: deepCrmIdentity,
    realtimeHub: { publishWs: async (...args: unknown[]) => { published.push(args) } },
    mcpSecretStore: createPgSecretStore(s.prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' }),
    ...overrides,
  } as unknown as RouteDeps
  return { app, deps, as: (next) => { actor = next }, published }
}

/**
 * A run parked on a DeepCRM card, as the worker's dispatch leaves it: the
 * suspended run, its checkpoint, and the request with both DeepCRM blocks.
 */
export const seedParkedDeepCrmApproval = async (
  s: DeepCrmSeed,
  input: {
    kind: 'confirm' | 'approval'
    requester: Person
    requiredRole?: 'admin' | 'owner' | null
    expiresAt?: Date
  },
) => {
  const { prisma } = s
  const original = await actorFor(s, input.requester, { orgRole: 'member', teamRole: 'member' })
  const thread = await prisma.thread.create({ data: { channelId: s.channelId } })
  const message = await prisma.message.create({
    data: { content: 'Merge the two Novak records', role: 'user', threadId: thread.id, userId: input.requester.id },
  })
  const run = await prisma.run.create({
    data: { agentId: s.sharedAgentId, status: 'waiting_approval', threadId: thread.id, triggerMessageId: message.id },
  })
  await captureRunAuthorityOrigin(prisma, run.id, original)
  await recordParkedChatAdmission(prisma, run, s.channelId, message.id, original)
  const task = await prisma.task.create({
    data: {
      agentId: s.sharedAgentId, organizationId: s.organizationId, purpose: message.content,
      runId: run.id, status: 'awaiting_approval',
    },
  })
  const checkpoint = await prisma.runCheckpoint.create({
    data: {
      agentId: s.sharedAgentId, generation: 1, note: 'Parked on DeepCRM.', organizationId: s.organizationId,
      reason: 'approval_required', runId: run.id, threadId: thread.id,
      sources: { version: 1, links: [], investigationReceipts: [] },
    },
  })
  const args = { survivor_id: 'rec_a', merged_ids: ['rec_b'] }
  const approval = await prisma.approvalRequest.create({
    data: {
      action: 'deepcrm.tool.continue',
      agentId: s.sharedAgentId,
      requesterId: s.sharedAgentId,
      argsHash: 'args-sha',
      channelId: s.channelId,
      continuationToken: randomUUID(),
      expiresAt: input.expiresAt ?? new Date(Date.now() + 60 * 60_000),
      organizationId: s.organizationId,
      projectId: s.projectId,
      teamId: s.teamId,
      reason: 'Approve merging Anna Novak into Anna Nováková?',
      requiredApproverUserId: input.kind === 'confirm' ? input.requester.id : null,
      runId: run.id,
      taskId: task.id,
      toolCallId: 'call-1',
      toolName: 'crm_merge_records',
      context: {
        deepCrm: {
          kind: input.kind,
          message: 'Approve merging Anna Novak into Anna Nováková?',
          tool: 'crm_merge_records',
          exposedName: 'mcp_crm_merge_records',
          requiredRole: input.kind === 'confirm' ? null : input.requiredRole ?? 'admin',
          requesterUserId: input.requester.id,
          requesterName: null,
          agentName: 'Sales Assistant',
          teamId: s.teamId,
          teamName: null,
          argumentsSummary: 'survivor_id: rec_a, merged_ids: [rec_b]',
        },
      },
      resumeState: {
        actorContext: captureActorAuthorityReference(original),
        args,
        interactive: true,
        messageId: message.id,
        deepCrm: {
          instanceId: randomUUID(),
          registryEntryId: randomUUID(),
          descriptorFingerprint: 'fingerprint',
          tool: 'crm_merge_records',
          exposedName: 'mcp_crm_merge_records',
          args,
          requestKey: input.kind,
          requestedSchema: { type: 'object' },
          requestState: 'opaque-aead-state',
          externalOrgId: s.externalOrgId,
          externalTeamId: s.externalTeamId,
        },
      },
    },
  })
  return { approval, checkpoint, message, run, task, thread, args }
}
