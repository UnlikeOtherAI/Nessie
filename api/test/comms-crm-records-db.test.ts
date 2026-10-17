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
import type { CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'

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
      data: { name: null, externalOrgId },
    })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: null } })
    const team = await prisma.team.create({
      data: { name: null, projectId: project.id, externalOrgId, externalTeamId: `visible-${suffix}` },
    })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const hiddenProject = await prisma.project.create({ data: { organizationId: org.id, name: null } })
    const hidden = await prisma.team.create({
      data: { name: null, projectId: hiddenProject.id, externalOrgId, externalTeamId: `hidden-${suffix}` },
    })
    await prisma.project.update({ where: { id: hiddenProject.id }, data: { teamId: hidden.id } })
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
    const path = `/api/comms/crm-records/businesses/deepcrm/${team.id}`
    const headers = { origin: 'https://app.example.test' }
    const revision = { authorityVersion: authority.updatedAt.toISOString(), schemaVersion: 'schema-1' }
    const directory = await app.inject({
      url: '/api/comms/crm-records/businesses?direction=forward&limit=25',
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
          (await app.inject({ url: `/api/comms/customers/deepcrm/${reference}/record-1${suffix}` }))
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
      `/api/comms/crm-records/businesses/deepcrm/${hidden.id}/schema`,
      `/api/comms/crm-records/businesses/hubspot/${team.id}/schema`,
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
    const peerProject = await prisma.project.create({ data: { organizationId: org.id, name: null } })
    const peer = await prisma.team.create({
      data: { name: null, projectId: peerProject.id, externalOrgId, externalTeamId: `peer-${suffix}` },
    })
    await prisma.project.update({ where: { id: peerProject.id }, data: { teamId: peer.id } })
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
        (await app.inject({ url: `/api/comms/customers/deepcrm/${team.externalTeamId}/record-1${suffix}` }))
          .statusCode,
        200,
      )
      const beforeSibling = readTeams.length
      assert.equal(
        (await app.inject({ url: `/api/comms/customers/deepcrm/${peer.id}/record-1${suffix}` })).statusCode,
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

  },
)
