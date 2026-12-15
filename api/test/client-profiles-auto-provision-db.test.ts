import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { DeepCrmHumanCall } from '@nessie/mcp-manage'
import { ClientProfileMappingSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { createDeepCrmAuthorityProvider } from '../src/services/comms/crm-records/deepcrm-authority.js'
import { createCrmRecordService } from '../src/services/comms/crm-records/service.js'
import { createCrmProfileSetupService } from '../src/services/comms/crm-records/profile-setup.js'
import { createCrmProfileProvisioning } from '../src/services/comms/crm-records/profile-provisioning.js'
import { CLIENT_PROFILE_OBJECTS } from '../src/services/comms/crm-records/profile-definitions.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

type Attribute = { slug: string; name: string; type: string; config: Record<string, unknown>;
  is_multi: boolean; is_required: boolean }
type ObjectType = { id: string; slug: string; plural_name: string; attributes: Attribute[] }
type Relation = { id: string; slug: string; from: string; to: string | null; cardinality: string }

/** An in-memory DeepCRM holding the standard template: people, companies and the works-at link. */
const fakeDeepCrm = () => {
  const attribute = (slug: string, type: string, extra: Partial<Attribute> = {}): Attribute =>
    ({ slug, name: slug, type, config: {}, is_multi: false, is_required: false, ...extra })
  const objects: ObjectType[] = [
    { id: 'obj-person', slug: 'person', plural_name: 'People', attributes: [
      attribute('name', 'personal_name', { is_required: true }), attribute('emails', 'email', { is_multi: true }),
      attribute('company', 'record_reference', { config: { objectTypes: ['company'], relationTypeSlug: 'person_works_at' } }),
    ] },
    { id: 'obj-company', slug: 'company', plural_name: 'Companies', attributes: [
      attribute('name', 'text', { is_required: true }), attribute('domains', 'domain', { is_multi: true }),
    ] },
  ]
  const relations: Relation[] = [
    { id: 'rel-works-at', slug: 'person_works_at', from: 'person', to: 'company', cardinality: 'many_to_one' },
  ]
  const state = { version: 1, approvalRequired: false, keys: [] as string[], defines: [] as string[] }
  const ok = (value: Record<string, unknown>) => ({ content: [], structuredContent: value })
  const refuse = (code: string) => ({ content: [], isError: true, structuredContent: { code, message: code } })
  const call: DeepCrmHumanCall = async (tool, args) => {
    if (tool === 'crm_schema_get' && !args.object_type) return ok({
      schema_version: state.version,
      object_types: objects.map((item) => ({ id: item.id, slug: item.slug, plural_name: item.plural_name,
        primary_attribute: 'name' })),
      relation_types: relations.map((item) => ({ id: item.id, slug: item.slug, forward_name: item.slug,
        from_object_type: item.from, to_object_type: item.to, cardinality: item.cardinality, archived_at: null })),
    })
    if (tool === 'crm_schema_get') {
      const object = objects.find((item) => item.slug === args.object_type)
      if (!object) return refuse('UNKNOWN_OBJECT_TYPE')
      return ok({ id: object.id, slug: object.slug, primary_attribute: 'name', archived_at: null,
        attributes: object.attributes.map((item) => ({ ...item, description: '', value_source: 'stored',
          archived_at: null })) })
    }
    if (tool === 'crm_records_query') return ok({ records: [], next_cursor: null })
    if (tool === 'crm_object_type_define' || tool === 'crm_attribute_define') {
      state.keys.push(String(args.idempotency_key))
      if (state.approvalRequired) return refuse('APPROVAL_REQUIRED')
    }
    if (tool === 'crm_object_type_define') {
      const slug = String(args.slug)
      if (objects.some((item) => item.slug === slug)) return refuse('SCHEMA_CONFLICT')
      objects.push({ id: `obj-${slug}`, slug, plural_name: String(args.plural_name),
        attributes: [attribute('name', 'text', { is_required: true })] })
      state.version++
      state.defines.push(`object:${slug}`)
      return ok({ id: `obj-${slug}`, slug })
    }
    if (tool === 'crm_attribute_define') {
      const object = objects.find((item) => item.slug === args.object_type)!
      const slug = String(args.slug)
      if (object.attributes.some((item) => item.slug === slug)) return refuse('SCHEMA_CONFLICT')
      const config = (args.config ?? {}) as Record<string, unknown>
      object.attributes.push(attribute(slug, String(args.type), { config,
        is_multi: Boolean(args.is_multi), is_required: Boolean(args.is_required) }))
      if (args.type === 'record_reference') {
        const targets = config.objectTypes as string[]
        relations.push({ id: `rel-${config.relationTypeSlug}`, slug: String(config.relationTypeSlug),
          from: object.slug, to: targets.length === 1 ? targets[0]! : null,
          cardinality: args.is_multi ? 'many_to_many' : 'many_to_one' })
      }
      state.version++
      state.defines.push(`field:${object.slug}:${slug}`)
      return ok({ id: `attr-${object.slug}-${slug}` })
    }
    throw new Error(`Unexpected DeepCRM tool ${tool}`)
  }
  return { objects, relations, state, call }
}

const setup = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `auto-profile-org-${suffix}`
  const org = await prisma.organization.create({ data: { name: `Auto profile ${suffix}`, externalOrgId } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Clients' } })
  const team = await prisma.team.create({ data: { name: 'Hugo', projectId: project.id, externalOrgId,
    externalTeamId: `auto-profile-team-${suffix}` } })
  const authority = await prisma.commsCrmAuthority.create({ data: {
    organizationId: org.id, teamId: team.id, provider: 'deepcrm', connectionRef: 'auto-profile', externalOrgId,
    externalTeamId: team.externalTeamId, objectType: 'person', displayNameAttribute: 'name',
    emailAttribute: 'emails',
  } })
  const actor = (role: 'admin' | 'member', id = randomUUID()): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: {
      requestId: randomUUID(),
      uoaTeamRoles: { [team.externalTeamId!]: role },
      uoaIdentity: { subject: `auto-profile-${id}`, tokenVersion: 1, organizationId: externalOrgId,
        teamId: team.externalTeamId! },
    },
  })
  const crm = fakeDeepCrm()
  let clock = Date.now()
  const deps = {
    prisma,
    encryptionKeyRing: 'auto-profile-test-key',
    secretResolver: { resolve: async () => null },
    deepCrm: { mcpUrl: 'https://deepcrm.example.test/mcp', identity: null },
    now: () => clock,
    resolveAuthorityProvider: async (input: { authority: { profileModel?: unknown } }) => {
      const parsed = ClientProfileMappingSchema.safeParse(input.authority.profileModel)
      return createDeepCrmAuthorityProvider({ call: crm.call, mapping: parsed.success ? parsed.data : null,
        protectedFields: ['name', 'emails'] })
    },
  }
  const records = createCrmRecordService({ ...deps,
    resolveProvider: async (input) => (await deps.resolveAuthorityProvider(input)).record(input.objectId!) })
  return { prisma, team, authority, actor, crm, deps, records,
    advance: (ms: number) => { clock += ms } }
}
const listLocations = (f: Awaited<ReturnType<typeof setup>>, actor: AuthorizedActionContext) =>
  f.records.list(actor, 'objects', { teamId: f.team.id, role: 'location', limit: 25 })

dbTest('A member opening Locations writes no schema and is told an administrator must finish setup', async (t) => {
  const f = await setup(t)
  const page = await listLocations(f, f.actor('member'))
  assert.deepEqual(page.scopes.map((scope) => scope.status), ['CRM_MODEL_UNCONFIGURED'])
  assert.deepEqual(f.crm.state.keys, [], 'A member reached a DeepCRM schema write')
  const stored = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.equal(stored.profileModel, null)
  assert.equal(stored.profileSetup, null)
  assert.equal(stored.updatedAt.getTime(), f.authority.updatedAt.getTime())
})

dbTest('An administrator\'s first read installs every standard record type once, idempotently', async (t) => {
  const f = await setup(t)
  const admin = f.actor('admin')
  const page = await listLocations(f, admin)
  assert.deepEqual(page.scopes.map((scope) => scope.status), ['ready'])
  const stored = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  const mapping = ClientProfileMappingSchema.parse(stored.profileModel)
  for (const spec of CLIENT_PROFILE_OBJECTS) assert.ok(mapping.objects[spec.role], `${spec.role} is not mapped`)
  // Existing standard objects are reused, never duplicated; only the Clients objects are added.
  assert.equal(mapping.objects.person, 'obj-person')
  assert.equal(mapping.objects.business, 'obj-company')
  assert.equal(mapping.objects.location, 'obj-nessie_location')
  assert.deepEqual(f.crm.objects.map((item) => item.slug).sort(), ['company', 'nessie_address',
    'nessie_affiliation', 'nessie_financial_observation', 'nessie_location', 'nessie_social', 'person'].sort())
  assert.deepEqual(mapping.relations.owned_by, ['rel-nessie_owned_by'])
  assert.ok(mapping.presentations.some((item) => item.objectId === 'obj-nessie_location'
    && item.fieldKey === 'opening_hours' && item.type === 'hours'))
  assert.equal(new Set(f.crm.state.defines).size, f.crm.state.defines.length, 'A definition was written twice')
  assert.ok(stored.updatedAt > f.authority.updatedAt, 'A new mapping did not advance the authority revision')
  assert.equal((stored.profileSetup as { automatic: { outcome: string } }).automatic.outcome, 'complete')
  // The installed model is exactly what the reviewed proposal would install: nothing left to do.
  const proposal = await createCrmProfileSetupService(f.deps).review(admin, { provider: 'deepcrm', teamId: f.team.id })
  assert.deepEqual(proposal.steps.filter((step) => step.state !== 'existing'), [])
  const audit = await f.prisma.auditLog.findFirstOrThrow({ where: { organizationId: f.authority.organizationId,
    action: 'comms.crm.model_installed' } })
  assert.equal((audit.metadata as { automatic?: boolean }).automatic, true)

  const writes = f.crm.state.keys.length
  f.advance(24 * 60 * 60_000)
  assert.deepEqual((await listLocations(f, f.actor('admin'))).scopes.map((scope) => scope.status), ['ready'])
  await createCrmProfileSetupService(f.deps).catalog(f.actor('admin'), { provider: 'deepcrm', teamId: f.team.id })
  assert.equal(f.crm.state.keys.length, writes, 'A complete model was provisioned again')
})

dbTest('An existing team keeps its own mapping and its half-finished objects are reused', async (t) => {
  const f = await setup(t)
  // A team that predates Locations: its own record type is mapped as businesses,
  // and an earlier attempt left an unmapped Clients locations object behind.
  f.crm.objects.push({ id: 'obj-venue', slug: 'venue', plural_name: 'Venues',
    attributes: [{ slug: 'name', name: 'Name', type: 'text', config: {}, is_multi: false, is_required: true }] },
  { id: 'obj-nessie_location', slug: 'nessie_location', plural_name: 'Locations',
    attributes: [{ slug: 'name', name: 'Name', type: 'text', config: {}, is_multi: false, is_required: true }] })
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: {
    profileModel: { version: 1, objects: { business: 'obj-venue' }, relations: {}, presentations: [] } } })
  const page = await listLocations(f, f.actor('admin'))
  assert.deepEqual(page.scopes.map((scope) => scope.status), ['ready'])
  const stored = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  const mapping = ClientProfileMappingSchema.parse(stored.profileModel)
  assert.equal(mapping.objects.business, 'obj-venue', 'A custom mapping was replaced')
  assert.equal(mapping.objects.location, 'obj-nessie_location')
  assert.equal(f.crm.state.defines.includes('object:nessie_location'), false, 'Locations were defined twice')
  assert.equal(f.crm.objects.filter((item) => item.slug === 'nessie_location').length, 1)
  assert.ok(f.crm.state.defines.includes('field:venue:legal_name'), 'The mapped business object was not completed')
})

dbTest('A refused or approval-gated attempt waits, keeps a manual setup intact and recovers by itself', async (t) => {
  const f = await setup(t)
  f.crm.state.approvalRequired = true
  const admin = f.actor('admin')
  assert.deepEqual((await listLocations(f, admin)).scopes.map((scope) => scope.status), ['CRM_MODEL_UNCONFIGURED'])
  const first = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.equal((first.profileSetup as { automatic: { outcome: string } }).automatic.outcome, 'approval_required')
  // The existing people and companies it found are kept, so the next attempt starts from them.
  assert.equal(ClientProfileMappingSchema.parse(first.profileModel).objects.person, 'obj-person')
  assert.equal(f.crm.state.keys.length, 1)
  await listLocations(f, admin)
  assert.equal(f.crm.state.keys.length, 1, 'A stopped attempt was retried at once')

  // Stopped again after the wait: only the retry marker changes, so open drafts stay valid.
  f.advance(7 * 60 * 60_000)
  await listLocations(f, admin)
  assert.equal(f.crm.state.keys.length, 2)
  const stopped = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.equal(stopped.updatedAt.getTime(), first.updatedAt.getTime(), 'A retry marker fenced open drafts')
  const attempts = f.crm.state.keys.length

  // A manual setup an administrator is running is never interrupted.
  f.advance(7 * 60 * 60_000)
  const manual = { version: 1, id: randomUUID(), state: 'running', expires: f.deps.now() + 60 * 60_000 }
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { profileSetup: manual } })
  await listLocations(f, admin)
  assert.equal(f.crm.state.keys.length, attempts, 'Automatic provisioning interrupted a manual setup')

  f.crm.state.approvalRequired = false
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { profileSetup: stopped.profileSetup! } })
  assert.deepEqual((await listLocations(f, admin)).scopes.map((scope) => scope.status), ['ready'])
})

dbTest('Only a person acting directly can provision; an agent run carrying an administrator cannot', async (t) => {
  const f = await setup(t)
  const admin = f.actor('admin')
  const carried = { ...admin, actionContext: { ...admin.actionContext, agentId: randomUUID() } } as AuthorizedActionContext
  const provisioning = createCrmProfileProvisioning(f.deps)
  const unchanged = await provisioning.ensure(carried, f.authority)
  assert.equal(unchanged.profileModel, null)
  await provisioning.ensure(f.actor('member'), f.authority)
  assert.deepEqual(f.crm.state.keys, [])
  const revoked = { ...admin, actionContext: { ...admin.actionContext, uoaTeamRoles: {} } }
  await provisioning.ensure(revoked, f.authority)
  assert.deepEqual(f.crm.state.keys, [])
})
