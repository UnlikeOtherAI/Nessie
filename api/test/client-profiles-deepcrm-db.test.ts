import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ClientProfileMapping } from '@nessie/schemas'
import { createCrmObjectDefinitionService } from '../src/services/comms/crm-records/object-definition.js'
import { createDeepCrmAuthorityProvider } from '../src/services/comms/crm-records/deepcrm-authority.js'
import type { CrmProfileDeps } from '../src/services/comms/crm-records/access.js'
import type { DeepCrmHumanCall } from '@nessie/mcp-manage'
import { clientOpeningHoursJsonSchema } from '../src/services/comms/crm-records/profile-definitions.js'
import { connectCrmConfirmationFixture } from './mcp-crm-confirmation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest(
  'Native DeepCRM object confirmation is frozen, reauthorized and audited; references are defined atomically',
  async (t) => {
    const prisma = new PrismaClient()
    const suffix = randomUUID()
    const org = await prisma.organization.create({
      data: { name: `Native profile ${suffix}`, externalOrgId: `native-org-${suffix}` },
    })
    t.after(async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.$disconnect()
    })
    const project = await prisma.project.create({
      data: { organizationId: org.id, name: 'Profiles' },
    })
    const team = await prisma.team.create({
      data: {
        projectId: project.id,
        name: 'Profiles',
        externalOrgId: org.externalOrgId,
        externalTeamId: `native-team-${suffix}`,
      },
    })
    const authority = await prisma.commsCrmAuthority.create({
      data: {
        organizationId: org.id,
        teamId: team.id,
        provider: 'deepcrm',
        connectionRef: 'native-fixture',
        externalOrgId: org.externalOrgId!,
        externalTeamId: team.externalTeamId,
        objectType: 'company',
        displayNameAttribute: 'name',
      },
    })
    const actor: AuthorizedActionContext = {
      actor: { actorType: 'user', actorId: randomUUID(), roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id },
      actionContext: {
        requestId: suffix,
        uoaTeamRoles: { [team.externalTeamId!]: 'admin' },
        uoaIdentity: {
          subject: `native-human-${suffix}`,
          organizationId: org.externalOrgId!,
          teamId: team.externalTeamId!,
          tokenVersion: 1,
        },
      },
    }
    let version = 1
    let created = false
    const calls: { tool: string; args: Record<string, unknown>; continuation: unknown }[] = []
    const ok = (value: Record<string, unknown>) => ({ content: [], structuredContent: value })
    const call: DeepCrmHumanCall = async (tool, args, continuation) => {
      calls.push({ tool, args, continuation })
      if (tool === 'crm_schema_get')
        return ok({
          schema_version: version,
          relation_types: [],
          object_types: [
            {
              id: 'actual-company-id',
              slug: 'company',
              plural_name: 'Companies',
              primary_attribute: 'name',
            },
            {
              id: 'actual-location-id',
              slug: 'location',
              plural_name: 'Locations',
              primary_attribute: 'name',
            },
            ...(created
              ? [
                  {
                    id: 'actual-vehicle-id',
                    slug: 'vehicle',
                    plural_name: 'Vehicles',
                    primary_attribute: 'name',
                  },
                ]
              : []),
          ],
        })
      if (tool === 'crm_object_type_define') {
        if (!continuation)
          return {
            content: [],
            resultType: 'input_required',
            requestState: 'native-confirmation',
            inputRequests: {
              confirm: {
                method: 'elicitation/create',
                params: {
                  message: 'Define Vehicle?',
                  requestedSchema: {
                    type: 'object',
                    properties: { confirmed: { type: 'boolean' } },
                    required: ['confirmed'],
                  },
                },
              },
            },
          }
        assert.deepEqual(continuation, {
          requestState: 'native-confirmation',
          inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
        })
        created = true
        version++
        return ok({ id: 'actual-vehicle-id', slug: 'vehicle' })
      }
      if (tool === 'crm_attribute_define') return ok({ id: `attribute-${args.slug}` })
      throw new Error(`Unexpected native DeepCRM tool ${tool}`)
    }
    const provider = createDeepCrmAuthorityProvider({ call, mapping: null, protectedFields: [] })
    const deps: CrmProfileDeps = {
      prisma,
      encryptionKeyRing: 'native-profile-test-key',
      secretResolver: { resolve: async () => null },
      deepCrm: { mcpUrl: 'https://deepcrm.example.test/mcp', identity: null },
      resolveAuthorityProvider: async () => provider,
    }
    const scope = { teamId: team.id, provider: 'deepcrm' as const }
    const definition = {
      key: 'vehicle',
      singular: 'Vehicle',
      plural: 'Vehicles',
      description: 'Client fleet',
    }
    const service = createCrmObjectDefinitionService(deps)
    const pending = await service.define(actor, scope, {
      definition,
      schemaVersion: '1',
      authorityVersion: authority.updatedAt.toISOString(),
    })
    assert.equal(pending.state, 'confirmation')
    assert.equal(created, false)
    if (pending.state !== 'confirmation') return
    const before = calls.length
    const revoked = { ...actor, actionContext: { ...actor.actionContext, uoaTeamRoles: {} } }
    await assert.rejects(
      service.confirm(revoked, scope, pending.continuation),
      /CRM_SCOPE_NOT_FOUND/,
    )
    await assert.rejects(
      service.confirm(
        { ...actor, actor: { ...actor.actor, actorId: randomUUID() } },
        scope,
        pending.continuation,
      ),
      /CRM_CONFIRMATION_INVALID/,
    )
    assert.equal(calls.length, before, 'Revoked/foreign actors reached the provider')
    version = 7
    await assert.rejects(service.confirm(actor, scope, pending.continuation), /CRM_SCHEMA_CHANGED/)
    assert.equal(created, false)
    version = 1
    const freshService = createCrmObjectDefinitionService(deps)
    const mcp = await connectCrmConfirmationFixture(t, prisma, () => actor, { objects: freshService })
    const done = await mcp.call('confirm', { target: 'object',
      confirmation: { continuation: pending.continuation, confirmed: true } })
    assert.deepEqual(done, { state: 'done', objectId: 'actual-vehicle-id' })
    const writes = calls.filter((entry) => entry.tool === 'crm_object_type_define')
    assert.equal(writes.length, 2)
    assert.deepEqual(
      writes[0]!.args,
      writes[1]!.args,
      'Confirmation changed frozen definition arguments',
    )
    await assert.rejects(
      freshService.confirm(actor, scope, pending.continuation),
      /CRM_AUTHORITY_CHANGED/,
    )
    const audit = await prisma.auditLog.findFirst({
      where: { organizationId: org.id, action: 'comms.crm.object_defined' },
    })
    assert.ok(audit)
    assert.equal(audit.teamId, team.id)
    assert.deepEqual(audit.metadata, {
      provider: 'deepcrm',
      teamId: team.id,
      objectId: 'actual-vehicle-id',
    })
    assert.equal(JSON.stringify(audit.metadata).includes('Client fleet'), false)

    const mapping: ClientProfileMapping = {
      version: 1,
      objects: { business: 'actual-company-id', location: 'actual-location-id' },
      relations: {},
      presentations: [],
    }
    const atomic = await provider.defineProfileField(
      'actual-location-id',
      {
        key: 'nessie_owned_by',
        label: 'Owned by',
        type: 'reference',
        targets: ['business'],
        relation: 'owned_by',
        multiple: true,
      },
      mapping,
      'atomic-reference',
    )
    assert.deepEqual(atomic, { state: 'done' })
    assert.deepEqual(calls.at(-1)!.args, {
      object_type: 'location',
      slug: 'nessie_owned_by',
      name: 'Owned by',
      description: 'Owned by for this customer record.',
      type: 'record_reference',
      is_multi: true,
      is_required: false,
      config: { objectTypes: ['company'], relationTypeSlug: 'nessie_owned_by' },
      idempotency_key: 'atomic-reference',
    })
    assert.equal(calls.filter((entry) => entry.tool === 'crm_relation_type_define').length, 0)
    await provider.defineProfileField(
      'actual-location-id',
      { key: 'opening_hours', label: 'Opening hours', type: 'hours' },
      mapping,
      'native-hours',
    )
    assert.equal(calls.at(-1)!.args.type, 'json')
    assert.deepEqual(calls.at(-1)!.args.config, { schema: clientOpeningHoursJsonSchema() })
    await assert.rejects(
      provider.defineProfileField(
        'actual-location-id',
        {
          key: 'foreign',
          label: 'Foreign',
          type: 'reference',
          targets: ['person'],
          relation: 'affiliation_person',
        },
        mapping,
        'reject-foreign',
      ),
      /CRM_MODEL_INCOMPLETE/,
    )
  },
)
