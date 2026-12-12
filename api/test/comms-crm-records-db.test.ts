import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CrmFieldDefinition, CrmField } from '@nessie/schemas'
import { registerCommsCrmRecordRoutes } from '../src/routes/comms/crm-records.js'
import { registerCommsCustomerReadRoutes } from '../src/routes/comms/customer-read.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createCrmRecordService } from '../src/services/comms/crm-records/service.js'
import { CrmRecordError, type CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest(
  'CRM record routes enforce live team/kind/provider scope, schema administration, revision and human confirmation',
  async (t) => {
    const prisma = new PrismaClient()
    const app = Fastify()
    const suffix = randomUUID()
    // Admission supplies the human reference; CRM routes never need a local identity/profile row.
    const user = { id: randomUUID(), uoaSub: `crm-field-person-${suffix}` }
    const externalOrgId = `crm-field-org-${suffix}`
    const org = await prisma.organization.create({
      data: { name: `CRM record test ${suffix}`, externalOrgId },
    })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'CRM' } })
    const team = await prisma.team.create({
      data: { name: 'Visible', projectId: project.id, externalOrgId, externalTeamId: `visible-${suffix}` },
    })
    const hidden = await prisma.team.create({
      data: { name: 'Hidden', projectId: project.id, externalOrgId, externalTeamId: `hidden-${suffix}` },
    })
    const authority = await prisma.commsCrmAuthority.create({
      data: {
        organizationId: org.id,
        teamId: team.id,
        provider: 'deepcrm',
        connectionRef: 'field-test',
        externalOrgId,
        externalTeamId: team.externalTeamId,
        objectType: 'person',
        displayNameAttribute: 'name',
        updatedAt: new Date(Date.now() + 60_000),
      },
    })
    await prisma.commsCrmAuthority.create({
      data: {
        organizationId: org.id,
        teamId: hidden.id,
        provider: 'deepcrm',
        connectionRef: 'hidden-test',
        externalOrgId,
        externalTeamId: hidden.externalTeamId,
      },
    })
    let actor: AuthorizedActionContext = {
      actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id },
      actionContext: {
        requestId: suffix,
        uoaTeamRoles: { [team.externalTeamId!]: 'member' },
        uoaIdentity: {
          subject: user.uoaSub!,
          tokenVersion: 1,
          organizationId: externalOrgId,
          teamId: team.externalTeamId!,
        },
      },
    }
    const writes: unknown[] = []
    const resolutions: string[] = []
    const field: CrmField = {
      key: 'note',
      label: 'Note',
      description: '',
      type: 'text' as const,
      multiple: false,
      required: false,
      custom: true,
      archivable: true,
      readOnly: false,
      options: [],
      hasDefault: false,
    }
    const provider: CrmRecordProvider = {
      schema: async () => ({
        objectId: 'object-company',
        objectType: 'company',
        nameField: 'note',
        schemaVersion: 'schema-1',
        fields: [field],
      }),
      list: async () => ({ records: [], nextCursor: null }),
      get: async (id) => {
        if (id === 'deal') throw new Error('foreign record')
        return { id, displayName: 'Harbour', version: '4', values: { note: 'current' }, redactedKeys: [] }
      },
      create: async (values) => {
        writes.push(values)
        return { state: 'done', recordId: 'created' }
      },
      update: async (id, values, version) => {
        writes.push({ id, values, version })
        return { state: 'done' }
      },
      defineField: async (definition) => {
        writes.push(definition)
        return { state: 'done' }
      },
      updateField: async () => ({ state: 'done' }),
      delete: async () => { throw new Error('unexpected delete') },
      restore: async () => { throw new Error('unexpected restore') },
      archiveField: async (key) => ({
        state: 'confirmation',
        tool: 'crm_attribute_archive',
        args: { object_type: 'company', attribute: key },
        requestState: 'provider-opaque-state',
        message: 'Hides 1 value.',
      }),
      continue: async (tool, args, continuation) => {
        writes.push({ tool, args, continuation })
        return { state: 'done' }
      },
    }
    const service = createCrmRecordService({
      prisma,
      encryptionKeyRing: 'test-key',
      secretResolver: { resolve: async () => null },
      deepCrm: { mcpUrl: 'https://deepcrm.example.test/mcp', identity: null },
      resolveProvider: async ({ authority: selected }) => {
        resolutions.push(selected.teamId)
        return provider
      },
    })
    const deps = {
      prisma,
      encryptionKeyRing: 'test-key',
      requireActorContext: () => actor,
      requireUserActor: (
        context: AuthorizedActionContext,
        reply: { code: (status: number) => { send: (body: unknown) => void } },
      ) => {
        if (context.actor.actorType === 'user') return true
        reply.code(403).send({ error: { code: 'HUMAN_REQUIRED' } })
        return false
      },
      parseHeaderValue: (value: string | undefined) => value,
      isJsonContentType: () => true,
      allowedCorsOrigins: new Set(['https://app.example.test']),
      config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    } as unknown as RouteDeps
    registerCommsCrmRecordRoutes(app, deps, service)
    const readTeams: string[] = []
    const unused = async (): Promise<never> => {
      throw new Error('Unexpected base-reader operation')
    }
    registerCommsCustomerReadRoutes(app, deps, async ({ authority: selected }) => {
      readTeams.push(selected.teamId)
      return {
        list: unused,
        create: unused,
        findByIdentity: unused,
        listByLifecycle: unused,
        lifecycleStages: async () => ({ stages: [] }), lifecycleSummary: unused,
        mergeRecords: unused,
        unmergeRecords: unused,
        get: async (id) => ({
          key: { provider: 'deepcrm', orgId: externalOrgId, teamId: selected.externalTeamId!, recordId: id },
          displayName: 'Harbour',
          emails: [],
          phones: [],
          fetchedAt: new Date().toISOString(),
        }),
        import: {
          properties: unused,
          defineTextProperty: unused,
          createRecord: unused,
          readFields: async () => [{ key: 'note', label: 'Note', type: 'text', values: ['current'] }],
        },
      }
    })
    t.after(async () => {
      await app.close()
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.$disconnect()
    })
    const path = `/api/v1/comms/crm-records/businesses/deepcrm/${team.id}`
    const headers = { origin: 'https://app.example.test' }
    const revision = { authorityVersion: authority.updatedAt.toISOString(), schemaVersion: 'schema-1' }
    const directory = await app.inject({
      url: '/api/v1/comms/crm-records/businesses?direction=forward&limit=25',
    })
    assert.equal(directory.statusCode, 200)
    assert.deepEqual(
      directory.json().data.scopes.map((scope: { teamId: string }) => scope.teamId),
      [team.id],
    )
    assert.deepEqual(resolutions, [team.id], 'reads stay inside the selected team')
    for (const reference of [team.id, team.externalTeamId!]) {
      for (const suffix of ['', '/fields']) {
        assert.equal(
          (await app.inject({ url: `/api/v1/comms/customers/deepcrm/${reference}/record-1${suffix}` }))
            .statusCode,
          200,
        )
      }
    }
    assert.ok(
      readTeams.every((id) => id === team.id),
      'Canonical and legacy base reads must resolve the entitled team',
    )
    for (const url of [
      `/api/v1/comms/crm-records/businesses/deepcrm/${hidden.id}/schema`,
      `/api/v1/comms/crm-records/businesses/hubspot/${team.id}/schema`,
    ]) {
      assert.equal((await app.inject({ url })).statusCode, 404)
    }
    const definition: CrmFieldDefinition = {
      key: 'new_field',
      label: 'New field',
      description: '',
      type: 'text',
      multiple: false,
      options: [],
    }
    const denied = await app.inject({
      method: 'POST',
      url: `${path}/fields`,
      headers,
      payload: { ...revision, field: definition },
    })
    assert.equal(denied.statusCode, 403)
    assert.equal(denied.json().error.code, 'CRM_SCHEMA_FORBIDDEN')
    assert.equal(writes.length, 0)
    actor.actionContext.uoaTeamRoles = { [team.externalTeamId!]: 'admin' }
    const csrf = await app.inject({
      method: 'PATCH',
      url: `${path}/records/record-1`,
      headers: { origin: 'https://foreign.example' },
      payload: { ...revision, values: { note: 'next' }, version: '4' },
    })
    assert.equal(csrf.statusCode, 403)
    assert.equal(writes.length, 0)
    const stale = await app.inject({
      method: 'PATCH',
      url: `${path}/records/record-1`,
      headers,
      payload: { ...revision, values: { note: 'next' }, version: '3' },
    })
    assert.equal(stale.statusCode, 409)
    assert.equal(writes.length, 0)
    const archive = await app.inject({
      method: 'POST',
      url: `${path}/fields/note/archive`,
      headers,
      payload: { ...revision, confirmed: true },
    })
    assert.equal(archive.statusCode, 200)
    assert.equal(archive.json().data.state, 'confirmation')
    const token = archive.json().data.continuation as string
    assert.ok(!token.includes('provider-opaque-state'))
    assert.equal(writes.length, 0)
    const wrongScope = await app.inject({
      method: 'POST',
      url: path.replace('businesses', 'contacts') + '/continue',
      headers,
      payload: { continuation: token, confirmed: true },
    })
    assert.equal(wrongScope.statusCode, 403)
    assert.equal(writes.length, 0)
    const wrongPerson = { ...actor, actor: { ...actor.actor, actorId: randomUUID() } }
    const original = actor
    actor = wrongPerson
    const deniedPerson = await app.inject({
      method: 'POST',
      url: `${path}/continue`,
      headers,
      payload: { continuation: token, confirmed: true },
    })
    assert.equal(deniedPerson.statusCode, 403)
    actor = original
    const confirmed = await app.inject({
      method: 'POST',
      url: `${path}/continue`,
      headers,
      payload: { continuation: token, confirmed: true },
    })
    assert.equal(confirmed.statusCode, 200)
    assert.equal(confirmed.json().data.state, 'done')
    assert.equal(writes.length, 1)
    const advanced = await prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })
    assert.ok(
      advanced.updatedAt > authority.updatedAt,
      'Successful writes must advance the revision despite clock skew',
    )
    const replay = await app.inject({
      method: 'POST',
      url: `${path}/continue`,
      headers,
      payload: { continuation: token, confirmed: true },
    })
    assert.equal(replay.statusCode, 409)
    assert.equal(writes.length, 1)
    const audit = await prisma.auditLog.findFirst({
      where: { organizationId: org.id, action: 'comms.crm.field_archived' },
    })
    assert.ok(audit)
    assert.equal(audit.teamId, team.id)
    assert.deepEqual(audit.metadata, {
      teamId: team.id,
      kind: 'businesses',
      provider: 'deepcrm',
      fieldKeys: ['note'],
    })
    await prisma.commsCrmAuthority.update({
      where: { id: authority.id },
      data: { updatedAt: new Date(Date.now() + 1000) },
    })
    const changed = await app.inject({
      method: 'POST',
      url: `${path}/fields`,
      headers,
      payload: { ...revision, field: definition },
    })
    assert.equal(changed.statusCode, 409)
    assert.equal(writes.length, 1)
    const peer = await prisma.team.create({
      data: { name: 'Other visible', projectId: project.id, externalOrgId, externalTeamId: `peer-${suffix}` },
    })
    // A historical authority reference may be ambiguous even though UOA teams are distinct.
    await prisma.commsCrmAuthority.create({
      data: {
        organizationId: org.id,
        teamId: peer.id,
        provider: 'deepcrm',
        connectionRef: 'peer-test',
        externalOrgId,
        externalTeamId: team.externalTeamId,
      },
    })
    actor.actionContext.uoaTeamRoles = { [team.externalTeamId!]: 'admin', [peer.externalTeamId!]: 'member' }
    // The person is in both teams; with one selected, the legacy reference
    // resolves inside it and the other team's authority is never a candidate.
    for (const suffix of ['', '/fields']) {
      assert.equal(
        (await app.inject({ url: `/api/v1/comms/customers/deepcrm/${team.externalTeamId}/record-1${suffix}` }))
          .statusCode,
        200,
      )
      const beforeSibling = readTeams.length
      assert.equal(
        (await app.inject({ url: `/api/v1/comms/customers/deepcrm/${peer.id}/record-1${suffix}` })).statusCode,
        404,
      )
      assert.equal(readTeams.length, beforeSibling, 'another team’s read never enters a provider')
    }
    const actingAgentId = randomUUID()
    const current = await prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })
    await service.write({ ...actor, actionContext: { ...actor.actionContext,
      agentId: actingAgentId, toolId: 'clients_affiliation_create' } },
    { kind: 'businesses', provider: 'deepcrm', teamId: team.id }, {
      operation: 'create', authorityVersion: current.updatedAt.toISOString(),
      schemaVersion: 'schema-1', values: { note: 'via agent' },
    })
    const createdAudit = await prisma.auditLog.findFirst({
      where: { organizationId: org.id, action: 'comms.crm.record_created' },
      orderBy: { createdAt: 'desc' },
    })
    assert.ok(createdAudit)
    assert.equal((createdAudit.metadata as Record<string, unknown>)['agentId'], actingAgentId)
    actor = { ...actor, actor: { ...actor.actor, actorType: 'agent' } }
    const agent = await app.inject({
      method: 'POST',
      url: `${path}/fields`,
      headers,
      payload: { ...revision, field: definition },
    })
    assert.equal(agent.statusCode, 403)
    actor = original
    Object.assign(field, { key: 'lifecycle_stage', type: 'select', custom: false, archivable: false,
      options: [{ value: 'prospect', label: 'Prospect' }, { value: 'customer', label: 'Customer' }] })
    const liveAuthority = await prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })
    const stageWrite = { authorityVersion: liveAuthority.updatedAt.toISOString(), schemaVersion: 'schema-1',
      field: { key: 'lifecycle_stage', label: 'Lifecycle stage', description: '', type: 'select', multiple: false,
        options: [{ value: 'prospect', label: 'Trial', icon: 'star', color: '#123456' }] } }
    const saveStages = await app.inject({ method: 'PUT', url: `${path}/fields/lifecycle_stage`, headers, payload: stageWrite })
    assert.equal(saveStages.statusCode, 200, saveStages.body)
    assert.equal(saveStages.json().data.state, 'done')
    const stored = await prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })
    assert.deepEqual((stored.profileModel as { optionStyles: unknown }).optionStyles, [{
      objectId: 'object-company', objectType: 'company', fieldKey: 'lifecycle_stage', optionKey: 'prospect',
      icon: 'star', color: '#123456',
    }], 'only presentation references, not CRM names or record values, persist locally')
    assert(stored.updatedAt > liveAuthority.updatedAt, 'every replica must observe the new revision')
    const rendered = await app.inject({ url: `${path}/schema` })
    assert.equal(rendered.json().data.fields[0].options[0].icon, 'star')
    assert.equal(rendered.json().data.fields[0].options[0].color, '#123456')
    const staleStages = await app.inject({ method: 'PUT', url: `${path}/fields/lifecycle_stage`, headers, payload: stageWrite })
    assert.equal(staleStages.statusCode, 409)

    await t.test('human record lifecycle rechecks selected team, exact record, policy, state and sealed confirmation', async () => {
      let deletedAt: string | null = null
      let version = '4'
      let deny = false
      let needsConfirmation = true
      let dispatches = 0
      const row = () => ({ id: 'record-1', displayName: 'Harbour', version, values: { note: 'current' },
        redactedKeys: [], deletedAt })
      const apply = (restore: boolean) => {
        deletedAt = restore ? null : new Date().toISOString()
        version = String(Number(version) + 1)
        return { state: 'done' as const }
      }
      provider.get = async (id, options) => {
        if (id !== 'record-1' || deletedAt && !options?.includeDeleted)
          throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
        return row()
      }
      provider.list = async input => ({ records: Boolean(deletedAt) === (input.recordState === 'deleted') ? [row()] : [],
        nextCursor: null })
      provider.delete = async id => {
        dispatches++
        if (deny) throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
        return needsConfirmation ? { state: 'confirmation', tool: 'crm_record_delete', args: { id,
          expected_version: Number(version) }, requestState: 'native-delete-challenge', message: 'Delete record?' }
          : apply(false)
      }
      provider.restore = async () => { dispatches++; return apply(true) }
      provider.continue = async (_tool, _args, continuation) => {
        assert.equal(continuation.inputResponses.confirm.action, 'accept')
        dispatches++; return apply(false)
      }
      const payload = async () => ({ authorityVersion: (await prisma.commsCrmAuthority.findUniqueOrThrow({
        where: { id: authority.id } })).updatedAt.toISOString(), schemaVersion: 'schema-1', version, confirmed: true })
      const mutate = async (operation: string, body = undefined as unknown) => app.inject({ method: 'POST',
        url: `${path}/records/record-1/${operation}`, headers, payload: body ?? await payload() })
      const boundSchema = await app.inject({ url: `${path}/schema` })
      assert.match(boundSchema.json().data.authorityBinding, /^[a-f0-9]{64}$/)
      // Membership in the peer and organisation administration do not bypass the selected team.
      actor.actor.roles = ['admin']
      const foreign = await app.inject({ method: 'POST', url: `${path.replace(team.id, peer.id)}/records/record-1/delete`,
        headers, payload: await payload() })
      assert.equal(foreign.statusCode, 404)
      assert.equal(dispatches, 0)
      assert.equal((await mutate('delete', { ...await payload(), version: '3' })).statusCode, 409)
      assert.equal(dispatches, 0)
      deny = true
      assert.equal((await mutate('delete')).statusCode, 403)
      deny = false
      const challenge = await mutate('delete')
      assert.equal(challenge.json().data.state, 'confirmation')
      assert.equal(deletedAt, null, 'a challenge is not deletion')
      const token = challenge.json().data.continuation
      const originalActor = actor.actor.actorId
      actor.actor.actorId = randomUUID()
      assert.equal((await app.inject({ method: 'POST', url: `${path}/continue`, headers,
        payload: { continuation: token, confirmed: true } })).statusCode, 403)
      actor.actor.actorId = originalActor
      version = '5'
      assert.equal((await app.inject({ method: 'POST', url: `${path}/continue`, headers,
        payload: { continuation: token, confirmed: true } })).statusCode, 409)
      version = '4'
      const done = await app.inject({ method: 'POST', url: `${path}/continue`, headers,
        payload: { continuation: token, confirmed: true } })
      assert.equal(done.statusCode, 200, done.body)
      assert.equal((await app.inject({ url: `${path}/records/record-1` })).statusCode, 404)
      assert.equal((await app.inject({ url: `${path}/records/record-1?includeDeleted=true` })).json().data.record.deletedAt,
        deletedAt, 'fresh include-deleted read recovers the original id')
      assert.equal((await app.inject({ url: `/api/v1/comms/crm-records/businesses?teamId=${team.id}` })).json().data.records.length, 0)
      assert.equal((await app.inject({ url: `/api/v1/comms/crm-records/businesses?teamId=${team.id}&recordState=deleted` }))
        .json().data.records[0].id, 'record-1')
      assert.equal((await mutate('restore')).statusCode, 200)
      assert.equal(deletedAt, null)
      assert.equal((await app.inject({ url: `${path}/records/record-1` })).statusCode, 200)
      needsConfirmation = false
      assert.equal((await mutate('delete')).statusCode, 200)
      const audit = await prisma.auditLog.findFirst({ where: { organizationId: org.id, action: 'comms.crm.record_deleted' } })
      assert.equal(audit?.resourceId, 'record-1')
      assert.deepEqual((audit?.metadata as { fieldKeys: string[] }).fieldKeys, [])
      assert.equal(JSON.stringify(audit?.metadata).includes('current'), false, 'no CRM values in audit')
    })


  },
)
