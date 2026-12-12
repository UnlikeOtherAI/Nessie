import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import { openTableImportAttachment } from '@nessie/knowledge'
import {
  createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing, QueueRetryAfterError, toEncryptionKeyRing,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, TeamDataImportJobPayloadSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { getImport, startImport, type TableImportSourceReference } from '@nessie/team-data'
import { cleanQueue, liveRows } from '../../../packages/team-data/test/support/imports.js'
import { dbTest, tablesFixture } from '../../../packages/team-data/test/tables-fixture.js'
import { executeTeamDataImportJob } from '../../src/control/team-data-import.js'

const encryption = 'isolated-table-import-authority-test'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem',
}).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'import', clientSecret: 'fixture', privateKeyPem }

const fixture = async (t: TestContext, hosted: boolean) => {
  const f = await tablesFixture(t)
  const user = await f.user()
  const viewer = { ...f.viewer, actor: { kind: 'user' as const, userId: user.id } }
  cleanQueue(t, f)
  const identity = { subject: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
    tokenVersion: 3, assuranceCredentialId: randomUUID() }
  if (hosted) {
    await f.prisma.organization.update({ where: { id: f.organization.id }, data: {
      name: null, externalOrgId: identity.organizationId,
    } })
    await f.prisma.team.update({ where: { id: f.team.id }, data: {
      name: null, externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
    } })
    await f.prisma.user.update({ where: { id: user.id }, data: {
      email: null, displayName: null, uoaSub: identity.subject,
    } })
    const id = identity.assuranceCredentialId
    await f.prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: id, subject: identity.subject,
      organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
      clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', id) } })
    t.after(() => f.prisma.uoaAssuranceCredential.deleteMany({ where: { id } }).then(() => undefined))
  } else {
    await f.prisma.organizationMember.create({ data: { organizationId: f.organization.id, userId: user.id } })
    await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: user.id } })
  }
  const csv = Buffer.from(['Name', ...Array.from({ length: 502 }, (_, i) => String(i))].join('\n'))
  const file = await f.prisma.attachment.create({ data: { organizationId: f.organization.id, mime: 'text/csv',
    kind: 'file', uploaderId: user.id, filename: 'names.csv', sizeBytes: csv.length, storageKey: randomUUID() } })
  let opens = 0
  const fileService = { openStream: async () => { opens++; return { stream: Readable.from([csv]) } } } as never
  const reference: TableImportSourceReference = { kind: 'attachment', id: file.id, name: file.filename,
    format: 'csv', attachmentId: file.id, versionId: null }
  const origin = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: f.base, actionContext: { requestId: randomUUID(), ...(hosted ? { uoaIdentity: identity } : {}) } })
  const start = async (authority?: AuthorizedActionContext) => {
    const started = await startImport(f.deps, viewer, { origin: authority,
      source: { reference, ...openTableImportAttachment(fileService, f.organization.id, reference) }, name: 'Names',
      mapping: [{ source: 0, heading: 'Name', column: { name: 'Name', key: 'name', kind: 'text' } }] })
    const job = await f.prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `team-data.import:${started.id}` } })
    assert.equal(job.topic, 'team-data.import.authorized')
    return { started, payload: TeamDataImportJobPayloadSchema.parse(job.payload) }
  }
  return { f, viewer, file, fileService, start, origin, identity, opens: () => opens }
}

for (const outcome of ['resume', 'team-switched', 'revoked'] as const) {
  dbTest(`queued import rechecks its original UOA grant between batches and after restart: ${outcome}`, async t => {
    const { f, viewer, fileService, start, origin, identity } = await fixture(t, true)
    const { started, payload } = await start(origin)
    const progress = () => getImport(f.deps, viewer, started.id)
    let interrupt = true
    const admission = createUoaHumanAdmission(f.prisma, { settings,
      assuranceResolver: createUoaAssuranceResolver(f.prisma, encryption), resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (url: URL, init?: RequestInit) => {
        if (interrupt && (await progress()).rowsDone === 500) return new Response(null, { status: 503 })
        const team = !interrupt && outcome === 'team-switched' ? randomUUID() : identity.teamId
        const ref = (JSON.parse(String(init?.body ?? '{}')) as { assurance_ref?: string }).assurance_ref
        return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
          ok: true, active: true, assurance_id: ref, method: 'sso', policy_generation: 1,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          recheck_by: new Date(Date.now() + 60_000).toISOString(),
        } : { org: { org_id: identity.organizationId, org_role: 'member', teams: [team],
          team_roles: { [team]: 'member' } } }), { status: 200 })
      } })
    const execute = () => executeTeamDataImportJob({ prisma: f.prisma, teamData: f.connections, fileService,
      humanAuthorityAdmission: admission }, payload)
    await assert.rejects(execute(), QueueRetryAfterError)
    assert.equal((await progress()).rowsDone, 500)
    interrupt = false
    if (outcome === 'revoked') await f.prisma.uoaAssuranceCredential.update({
      where: { id: identity.assuranceCredentialId }, data: { revokedAt: new Date() },
    })
    await execute()
    await execute()
    const result = await progress()
    const count = outcome === 'resume' ? 502 : 500
    assert.deepEqual([result.state, result.rowsDone], [outcome === 'resume' ? 'done' : 'failed', count])
    if (outcome !== 'resume') assert.match(result.failure?.message ?? '', /original access/)
    assert.deepEqual(await liveRows(f, started.tableId, 'name'), { rows: count, uniques: count, rowCount: count })
  })
}

dbTest('a local import cannot reopen a file its original person lost after acceptance', async t => {
  const { f, viewer, file, fileService, start, origin, opens } = await fixture(t, false)
  const { payload, started } = await start(origin)
  const before = opens()
  await f.prisma.attachment.update({ where: { id: file.id }, data: { uploaderId: null } })
  await executeTeamDataImportJob({ prisma: f.prisma, teamData: f.connections, fileService }, payload)
  const result = await getImport(f.deps, viewer, started.id)
  assert.deepEqual([result.state, result.rowsDone, result.failure?.path, opens()], ['failed', 0, '/source', before])
})

for (const hosted of [true, false]) {
  dbTest(`an import missing legacy authority uses the original local membership only (hosted=${hosted})`, async t => {
    const { f, fileService, viewer, start, opens } = await fixture(t, hosted)
    const { payload, started } = await start()
    await f.connections.withTeamDatabase(f.team.id, 'write', ({ client }) =>
      client.query('UPDATE td.imports SET execution_actor = NULL WHERE id = $1', [started.id]).then(() => undefined))
    const before = opens()
    await executeTeamDataImportJob({ prisma: f.prisma, teamData: f.connections, fileService }, payload)
    const result = await getImport(f.deps, viewer, started.id)
    assert.deepEqual([result.state, result.rowsDone], hosted ? ['failed', 0] : ['done', 502])
    if (hosted) assert.equal(opens(), before)
  })
}
