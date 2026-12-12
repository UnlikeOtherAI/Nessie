import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerCrmProfileRoutes } from '../src/routes/comms/crm-profiles.js'
import { PrismaClient, type Prisma } from '@prisma/client'
import type { AuthorizedActionContext, ClientProfileMapping } from '@nessie/schemas'
import { createCrmProfileSetupService } from '../src/services/comms/crm-records/profile-setup.js'
import { createCrmRelationService } from '../src/services/comms/crm-records/relations.js'
import { createHubSpotAuthorityProvider } from '../src/services/comms/crm-records/hubspot-authority.js'
import {
  readProfileMapping,
  type CrmProfileDeps,
} from '../src/services/comms/crm-records/access.js'
import { validateProfileValues } from '../src/services/comms/crm-records/profile-values.js'
import { clientProfileHubSpot } from './fixtures/client-profile-hubspot.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest(
  'Native HubSpot profile setup discovers self-pairs, preserves receipts and recovers a lost composite response',
  async (t) => {
    const prisma = new PrismaClient()
    const suffix = randomUUID()
    const org = await prisma.organization.create({
      data: { name: `Profile ${suffix}`, externalOrgId: `org-${suffix}` },
    })
    t.after(async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.$disconnect()
    })
    const project = await prisma.project.create({
      data: { organizationId: org.id, name: 'Profile' },
    })
    const team = await prisma.team.create({
      data: {
        projectId: project.id,
        name: 'Profile',
        externalOrgId: org.externalOrgId,
        externalTeamId: `team-${suffix}`,
      },
    })
    const authority = await prisma.commsCrmAuthority.create({
      data: {
        organizationId: org.id,
        teamId: team.id,
        provider: 'hubspot',
        connectionRef: 'profile-fixture',
        providerAccountId: '123',
        externalOrgId: org.externalOrgId!,
        externalTeamId: team.externalTeamId,
      },
    })
    const actor: AuthorizedActionContext = {
      actor: { actorType: 'user', actorId: randomUUID(), roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id },
      actionContext: {
        requestId: suffix,
        uoaTeamRoles: { [team.externalTeamId!]: 'admin' },
        uoaIdentity: {
          subject: `person-${suffix}`,
          tokenVersion: 1,
          organizationId: org.externalOrgId!,
          teamId: team.externalTeamId!,
        },
      },
    }
    const native = clientProfileHubSpot()
    let failSnapshot = false
    const deps: CrmProfileDeps = {
      prisma,
      encryptionKeyRing: 'profile-test-key',
      secretResolver: { resolve: async () => null },
      deepCrm: { mcpUrl: 'https://deepcrm.example.test/mcp', identity: null },
      resolveAuthorityProvider: async ({ authority: current }) => {
        if (failSnapshot) {
          failSnapshot = false
          throw new Error('post-write metadata read unavailable')
        }
        return createHubSpotAuthorityProvider({
          accessToken: 'fixture-token',
          mapping: readProfileMapping(current),
          fetchImpl: native.fetchImpl,
        })
      },
    }
    const scope = { provider: 'hubspot' as const, teamId: team.id }
    let service = createCrmProfileSetupService(deps)
    const proposal = await service.review(actor, scope)
    assert.equal(proposal.supported, true)
    let progress = await service.install(actor, scope, { ...proposal })
    native.faultAfterField('address', () => {
      failSnapshot = true
    })
    let interruptions = 0
    for (let count = 0; count < 180 && progress.state !== 'complete'; count++) {
      try {
        progress = await service.advance(actor, scope, { setupId: progress.setupId })
      } catch (error) {
        assert.match(String(error), /post-write metadata read unavailable/)
        interruptions++
        service = createCrmProfileSetupService(deps)
        progress = (await service.status(actor, scope))!
      }
      assert.ok(
        ['running', 'complete'].includes(progress.state),
        `Setup stalled at ${progress.step}: ${progress.state}`,
      )
    }
    assert.equal(interruptions, 1)
    assert.equal(progress.state, 'complete')
    const catalog = await service.catalog(actor, scope)
    const mapping = catalog.mapping!
    assert.equal(new Set(Object.values(mapping.objects)).size, 7)
    assert.ok(mapping.relations.legal_parent?.every((id) => id.startsWith('0-2/0-2/USER_DEFINED/')))
    const stored = await prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })
    assert.equal((stored.profileSetup as { receipts: string[] }).receipts.length, progress.total)
    const addressCreates = native.calls.filter(
      (call) =>
        call.method === 'POST' &&
        call.path.includes('/crm/properties/') &&
        call.body.name === 'address',
    )
    assert.equal(
      addressCreates.length,
      2,
      'Location/address properties were not retried after a lost response',
    )
    const location = await (
      await (
        await deps.resolveAuthorityProvider!({
          authority: stored,
          viewer: {} as never,
          secretResolver: deps.secretResolver,
          deepCrm: deps.deepCrm,
        })
      ).record(mapping.objects.location!)
    ).schema()
    assert.equal(location.fields.find((field) => field.key === 'address')?.type, 'location')
    assert.equal(location.fields.find((field) => field.key === 'opening_hours')?.type, 'hours')
    const invalid: ClientProfileMapping = {
      ...mapping,
      relations: { ...mapping.relations, legal_parent: mapping.relations.affiliation_person },
    }
    await assert.rejects(
      service.mapping(actor, scope, {
        authorityVersion: catalog.authorityVersion,
        schemaVersion: catalog.schemaVersion,
        mapping: invalid,
      }),
      /CRM_MAPPING_INVALID/,
    )
    const revoked = { ...actor, actionContext: { ...actor.actionContext, uoaTeamRoles: {} } }
    await assert.rejects(service.status(revoked, scope), /CRM_SCOPE_NOT_FOUND/)

    native.putRecord(mapping.objects.business!, 'child', { name: 'Child' })
    native.putRecord(mapping.objects.business!, 'old', { name: 'Old parent' })
    native.putRecord(mapping.objects.business!, 'new', { name: 'New parent' })
    const relationId = mapping.relations.legal_parent![0]!
    const relation = catalog.relations.find((item) => item.id === relationId)!
    const nativeLabel = native.labels
      .get(`${relation.fromObjectId}/${relation.toObjectId}`)!
      .find((item) => relationId.endsWith(`/${item.typeId}`))!
    native.links.set(
      `${mapping.objects.business}/child/${mapping.objects.business}`,
      new Map([['old', [nativeLabel]]]),
    )
    const original = native.fetchImpl
    let failLink = true
    const failingDeps: CrmProfileDeps = {
      ...deps,
      resolveAuthorityProvider: async ({ authority: current }) =>
        createHubSpotAuthorityProvider({
          accessToken: 'fixture-token',
          mapping: readProfileMapping(current),
          fetchImpl: async (url, init) => {
            if (failLink && init?.method === 'PUT') {
              failLink = false
              throw new Error('link response unavailable')
            }
            return original(url, init)
          },
        }),
    }
    let relations = createCrmRelationService(failingDeps)
    const partial = await relations.write(actor, scope, mapping.objects.business!, 'child', {
      authorityVersion: catalog.authorityVersion,
      schemaVersion: catalog.schemaVersion,
      relationId,
      direction: 'from',
      targetObjectId: mapping.objects.business!,
      targetRecordId: 'new',
      operation: 'replace_parent',
      displacedRecordId: 'old',
      confirmed: true,
    })
    assert.equal(partial.state, 'partial')
    if (partial.state !== 'partial') return
    assert.equal(
      native.links.get(`${mapping.objects.business}/child/${mapping.objects.business}`)?.get('old')
        ?.length,
      0,
    )
    relations = createCrmRelationService(failingDeps)
    const pending = await relations.pending(actor, scope, mapping.objects.business!, 'child')
    assert.equal(pending?.state, 'partial')
    const other = { ...actor, actor: { ...actor.actor, actorId: randomUUID() } }
    await assert.rejects(
      relations.confirm(other, scope, mapping.objects.business!, 'child', partial.continuation),
      /CRM_CONFIRMATION_INVALID/,
    )
    const done = await relations.confirm(
      actor,
      scope,
      mapping.objects.business!,
      'child',
      partial.continuation,
    )
    assert.equal(done.state, 'done')
    assert.equal(await relations.pending(actor, scope, mapping.objects.business!, 'child'), null)
    assert.equal(
      native.links
        .get(`${mapping.objects.business}/child/${mapping.objects.business}`)
        ?.get('new')?.[0]?.typeId,
      nativeLabel.typeId,
    )
    assert.equal(
      (await prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } }))
        .relationWrite,
      null,
    )
    assert.equal(
      native.calls.filter(
        (call) => call.method === 'POST' && call.path.endsWith('/batch/labels/archive'),
      ).length,
      1,
      'Recovery repeated a successful unlink',
    )

    const provider = await failingDeps.resolveAuthorityProvider!({
      authority: stored,
      viewer: {} as never,
      secretResolver: deps.secretResolver,
      deepCrm: deps.deepCrm,
    })
    for (const key of ['money', 'source', 'basis'])
      await assert.rejects(
        validateProfileValues({
          objectId: mapping.objects.financial_observation!,
          record: {
            id: 'observation',
            displayName: 'Observation',
            version: '1',
            redactedKeys: [],
            values: {
              name: 'Turnover',
              metric: 'turnover',
              money: { amount: '1', currency: 'GBP' },
              period_start: '2026-01-01',
              period_end: '2026-12-31',
              observed_on: '2026-09-30',
              source: 'Report',
              basis: 'reported',
            },
          },
          values: { [key]: null },
          mapping,
          provider,
        }),
        /CRM_FIELD_REQUIRED/,
      )
    await assert.rejects(
      validateProfileValues({
        objectId: mapping.objects.affiliation!,
        record: {
          id: 'affiliation',
          displayName: 'Role',
          version: '1',
          redactedKeys: [],
          values: {
            name: 'Role',
            person: { objectId: mapping.objects.person, recordId: 'person' },
            business: { objectId: mapping.objects.business, recordId: 'child' },
          },
        },
        values: { business: null },
        mapping,
        provider,
      }),
      /CRM_AFFILIATION_PLACE_REQUIRED/,
    )
    native.putRecord(mapping.objects.affiliation!, 'native-affiliation', { name: 'Staff role' })
    native.putRecord(mapping.objects.person!, 'native-person', {
      firstname: 'Native',
      lastname: 'Person',
    })
    const connect = (
      role: 'affiliation_business' | 'affiliation_person' | 'observation_entity',
      from: string,
      targetRole: 'business' | 'person',
      target: string,
    ) => {
      const relationId = mapping.relations[role]!.find(
        (id) =>
          catalog.relations.find((relation) => relation.id === id)?.toObjectId ===
          mapping.objects[targetRole],
      )!
      const relation = catalog.relations.find((item) => item.id === relationId)!
      const label = native.labels
        .get(`${relation.fromObjectId}/${relation.toObjectId}`)!
        .find((entry) => relationId.endsWith(`/${entry.typeId}`))!
      native.links.set(
        `${relation.fromObjectId}/${from}/${relation.toObjectId}`,
        new Map([[target, [label]]]),
      )
      return relationId
    }
    const businessLink = connect('affiliation_business', 'native-affiliation', 'business', 'child')
    const personLink = connect(
      'affiliation_person',
      'native-affiliation',
      'person',
      'native-person',
    )
    const app = Fastify()
    registerCrmProfileRoutes(app, deps, {
      actorFor: () => actor,
      answer: async (reply, action) => reply.send({ data: await action() }),
    })
    const path = `/api/v1/comms/crm-profiles/hubspot/${team.id}/objects/${mapping.objects.business}/records/child/relations`
    const related = await app.inject({
      method: 'GET',
      url:
        `${path}?relationId=${encodeURIComponent(businessLink)}` +
        '&relationDirection=to&direction=forward&history=false&limit=25',
    })
    assert.equal(related.statusCode, 200, related.body)
    assert.deepEqual(
      related.json().data.records.map((entry: { recordId: string }) => entry.recordId),
      ['native-affiliation'],
    )
    const wrongDirection = await app.inject({
      method: 'GET',
      url: `${path}?relationId=${encodeURIComponent(businessLink)}` + '&direction=to&limit=25',
    })
    assert.equal(
      wrongDirection.statusCode,
      400,
      'Pagination direction cannot become a relationship direction',
    )
    await app.close()

    const mutationCount = native.calls.filter(
      (call) => call.method !== 'GET' && !call.path.endsWith('/batch/read'),
    ).length
    for (const [relationId, objectId, recordId, error] of [
      [businessLink, mapping.objects.business!, 'child', /CRM_AFFILIATION_PLACE_REQUIRED/],
      [personLink, mapping.objects.person!, 'native-person', /CRM_FIELD_REQUIRED/],
    ] as const) {
      const latest = await service.catalog(actor, scope)
      await assert.rejects(
        relations.write(actor, scope, mapping.objects.affiliation!, 'native-affiliation', {
          authorityVersion: latest.authorityVersion,
          schemaVersion: latest.schemaVersion,
          relationId,
          direction: 'from',
          targetObjectId: objectId,
          targetRecordId: recordId,
          operation: 'unlink',
          confirmed: true,
        }),
        error,
      )
    }
    assert.equal(
      native.calls.filter((call) => call.method !== 'GET' && !call.path.endsWith('/batch/read'))
        .length,
      mutationCount,
      'A required native affiliation was unlinked before validation',
    )
    native.putRecord(mapping.objects.financial_observation!, 'foreign-turnover', {
      name: 'Other business turnover',
      metric: 'turnover',
      money: JSON.stringify({ amount: '0', currency: 'GBP' }),
      period_start: '2025-01-01',
      period_end: '2025-12-31',
      observed_on: '2026-09-30',
      source: 'Accounts',
      basis: 'reported',
    })
    connect('observation_entity', 'foreign-turnover', 'business', 'old')
    const latest = await service.catalog(actor, scope)
    await assert.rejects(
      relations.write(actor, scope, mapping.objects.business!, 'child', {
        authorityVersion: latest.authorityVersion,
        schemaVersion: latest.schemaVersion,
        relationId: mapping.relations.current_turnover![0]!,
        direction: 'from',
        targetObjectId: mapping.objects.financial_observation!,
        targetRecordId: 'foreign-turnover',
        operation: 'link',
        confirmed: true,
      }),
      /CRM_TURNOVER_SELECTION_INVALID/,
    )
    const audits = await prisma.auditLog.findMany({
      where: {
        organizationId: org.id,
        action: { in: ['comms.crm.model_installed', 'comms.crm.relation_updated'] },
      },
    })
    assert.equal(audits.filter((audit) => audit.action === 'comms.crm.model_installed').length, 1)
    assert.equal(audits.filter((audit) => audit.action === 'comms.crm.relation_updated').length, 1)
    assert.ok(
      audits.every(
        (audit) => audit.teamId === team.id && !JSON.stringify(audit.metadata).includes('Accounts'),
      ),
    )

    // Product persistence holds only references and structural setup receipts, never native field values.
    assert.equal(JSON.stringify(stored.profileModel).includes('Turnover'), false)
    assert.ok(stored.profileModel as Prisma.JsonValue)
  },
)
