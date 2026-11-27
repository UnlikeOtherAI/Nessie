import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { CustomerProviderError } from '@nessie/team-admin'
import type { McpToolResult } from '@nessie/mcp-client'
import { createFinanceClientService } from '../src/services/finance-clients/service.js'
import { createDeepCrmAuthorityProvider } from '../src/services/comms/crm-records/deepcrm-authority.js'
import { registerFinanceClientRoutes } from '../src/routes/finance-clients.js'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import type { CrmProfileDeps } from '../src/services/comms/crm-records/access.js'
import type { RouteDeps } from '../src/routes/types.js'

export const FINANCE_TEST_ENDPOINT = 'https://api.deepcrm.live/mcp'
export const financeNamespaceDbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
/** Endpoint transitions are installation-wide. Never run these tests against a shared/dev database. */
export const createFinanceClientFixture = async (options: {
  mountRoutes?: boolean
  authorityLifetimeSeconds?: number
  transactionTimeoutMs?: number
  connectionLimit?: 2 | 3 | 6
  journeyContact?: { id: string; name: string; email: string }
} = {}) => {
  assert.ok(financeNamespaceDbAvailable, 'Use an exclusive migrated database named clients_finance')
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', String(options.connectionLimit ?? 6))
  const prisma = new PrismaClient({ datasources: { db: { url: url.href } },
    ...(options.transactionTimeoutMs && { transactionOptions: { timeout: options.transactionTimeoutMs } }) })
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { uoaSub: 'finance-fixture-' + suffix, superAdmin: true } })
  const org = await prisma.organization.create({ data: { externalOrgId: 'finance-org-' + suffix } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Finance fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: 'finance-team-a-' + suffix } })
  // Distinct owning projects make canonical channel/file team boundaries represent the real team model.
  const siblingProject = await prisma.project.create({ data: { organizationId: org.id, name: 'Other team fixture' } })
  const sibling = await prisma.team.create({ data: { projectId: siblingProject.id, externalOrgId: org.externalOrgId,
    externalTeamId: 'finance-team-b-' + suffix } })
  const createAuthority = (teamId: string, externalTeamId: string) => prisma.commsCrmAuthority.create({ data: {
    organizationId: org.id, teamId, externalOrgId: org.externalOrgId, externalTeamId,
    provider: 'deepcrm', connectionRef: 'deep-crm', objectType: 'person', displayNameAttribute: 'name',
    emailAttribute: 'email', phoneAttribute: 'phone',
  } })
  const authority = await createAuthority(team.id, team.externalTeamId!)
  await createAuthority(sibling.id, sibling.externalTeamId!)
  const state = { actor: AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: suffix, uoaTeamRoles: { [team.externalTeamId!]: 'member',
      [sibling.externalTeamId!]: 'member' }, uoaIdentity: { subject: user.uoaSub!, tokenVersion: 1,
      organizationId: org.externalOrgId!, teamId: team.externalTeamId! } },
  }), mode: 'ready', primary: 'name', companyObjectId: randomUUID(), personObjectId: randomUUID(),
  createDecision: 'allowed' as 'allowed' | 'approval_required' | 'denied',
  admissionObjectId: null as string | null, admissionSchemaVersion: null as number | null,
  recordVersion: 4, catalogVersion: 1, denyEmail: false, hideName: false, pilot: true }
  const human = await createFinanceHumanAuthority(prisma, state.actor,
    [team.externalTeamId!, sibling.externalTeamId!], options.authorityLifetimeSeconds)
  state.actor = await human.admit()
  const hooks = { beforeProviderCall: null as null | ((tool: string, args: Record<string, unknown>) => Promise<void>),
    beforeAdmissionDelivery: null as null | (() => Promise<void>) }
  const calls: Array<{ tool: string; args: Record<string, unknown>; teamId: string; viewerId: string;
    subject: string | undefined }> = []
  const rawRecord = (id: string, objectType = 'company') => {
    const contact = options.journeyContact?.id === id ? options.journeyContact : undefined
    const name = state.hideName ? 'secret-name' : contact?.name ?? 'Harbour Studio'
    return { id, object_type: contact ? 'person' : objectType, display_name: name, version: state.recordVersion,
      data: { name, email: contact?.email ?? 'private@example.test', phone: '+442079460123',
        turnover: { amount: '2000000', currency: 'GBP' } },
      redacted_attributes: [...(state.denyEmail ? ['email'] : []), ...(state.hideName ? ['name'] : [])] }
  }
  const ok = (structuredContent: Record<string, unknown>): McpToolResult => ({
    content: [], structuredContent, isError: false,
  })
  const field = (slug: string, type = 'text') => ({ slug, name: slug, type, description: '', config: {},
    is_multi: false, is_required: false, value_source: 'stored', archived_at: null })
  const serviceDeps: CrmProfileDeps = { prisma, encryptionKeyRing: 'finance-isolated-test-ring',
    secretResolver: { resolve: async () => null }, deepCrm: { mcpUrl: FINANCE_TEST_ENDPOINT, identity: null },
    resolveAuthorityProvider: async ({ authority: selected, viewer }) => createDeepCrmAuthorityProvider({
      mapping: null, protectedFields: [], call: async (tool, args) => {
        calls.push({ tool, args, teamId: selected.teamId, viewerId: viewer.userId,
          subject: viewer.uoaIdentity?.subject })
        await hooks.beforeProviderCall?.(tool, args)
        if (state.mode === 'unavailable') throw new CustomerProviderError('UNAVAILABLE', 'fixture timeout')
        if (state.mode === 'denied') return { content: [], isError: true,
          structuredContent: { code: 'POLICY_DENIED' } }
        if (tool === 'crm_record_create_admission') {
          if (state.mode === 'admission-outage') throw new CustomerProviderError('UNAVAILABLE', 'fixture timeout')
          if (state.mode === 'admission-missing') return { content: [], isError: true,
            structuredContent: { code: 'TOOL_NOT_FOUND' } }
          const result = ok({ object_type_id: state.admissionObjectId
            ?? (args.object_type === 'company' ? state.companyObjectId : state.personObjectId),
          schema_version: state.admissionSchemaVersion ?? state.catalogVersion, create: state.createDecision,
          observed_at: new Date().toISOString() })
          await hooks.beforeAdmissionDelivery?.()
          return result
        }
        if (tool === 'crm_schema_get') {
          if (args.object_type) {
            if (state.mode === 'schema-denied' || state.mode === 'unknown-object' || state.mode === 'schema-error')
              return { content: [], isError: true, structuredContent: { code: state.mode === 'schema-denied'
                ? 'POLICY_DENIED' : state.mode === 'unknown-object'
                  ? 'UNKNOWN_OBJECT_TYPE' : 'UNCLASSIFIED_NATIVE_ERROR' } }
            const slug = String(args.object_type)
            return ok({ id: slug === 'company' ? state.companyObjectId : state.personObjectId,
              slug, primary_attribute: state.primary, archived_at: state.mode === 'archived' ? '2026-11-01' : null,
              attributes: [field('name'), field('email', 'email'), field('phone', 'phone'),
                field('turnover', 'currency')] })
          }
          return ok({ schema_version: state.catalogVersion, relation_types: [], object_types: [
            { id: state.companyObjectId, slug: 'company', plural_name: 'Businesses', primary_attribute: state.primary },
            { id: state.personObjectId, slug: 'person', plural_name: 'People', primary_attribute: 'name' },
            { id: 'native-location', slug: 'location', plural_name: 'Locations', primary_attribute: 'name' }] })
        }
        if (tool === 'crm_records_query' && args.object_type === 'person' && options.journeyContact) {
          return ok({ records: [rawRecord(options.journeyContact.id, 'person')], next_cursor: null })
        }
        if (tool === 'crm_records_query') return ok({ records: state.mode === 'empty' ? [] : args.cursor
          ? [rawRecord('record-3', String(args.object_type))]
          : [rawRecord('record-1', String(args.object_type)), rawRecord('record-2', String(args.object_type))],
        next_cursor: state.mode === 'empty' || args.cursor ? null : 'native-page-2' })
        assert.equal(tool, 'crm_record_get', 'no CRM writes may be invoked')
        if (args.id === 'missing' || args.id === 'hidden') return { content: [], isError: true,
          structuredContent: { code: args.id === 'hidden' ? 'POLICY_DENIED' : 'NOT_FOUND' } }
        return ok({ record: rawRecord(args.id === 'merged' ? 'survivor' : String(args.id),
          args.id === 'foreign-object' ? 'location' : 'company') })
      },
    }) }
  const service = createFinanceClientService(serviceDeps)
  const app = Fastify()
  const deps = { prisma, requireActorContext: () => state.actor,
    requireUserActor: (actor: typeof state.actor) => actor.actor.actorType === 'user',
    requireSuperAdmin: async (_actor: unknown, reply: { code: (status: number) => { send: (v: unknown) => void } }) => {
      const current = await prisma.user.findUnique({ where: { id: user.id }, select: { superAdmin: true } })
      if (current?.superAdmin) return true
      reply.code(403).send({ error: { code: 'FORBIDDEN' } }); return false
    }, parseHeaderValue: (value: string | undefined) => value, isJsonContentType: () => true,
    allowedCorsOrigins: new Set(['https://app.example.test']), config: { mode: 'hosted' },
  } as unknown as RouteDeps
  if (options.mountRoutes !== false) registerFinanceClientRoutes(app, deps, service)
  const close = async () => {
    await app.close()
    await human.close()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
  return { prisma, app, state, calls, org, team, sibling, authority, service, serviceDeps, human, hooks, close }
}
