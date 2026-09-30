import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createScopedPgPool, createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  withAdmittedTeamScope, type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; private-key PostgreSQL proof cannot skip.`)
  return value
}

test('private namespaces and upserts remain functional under exact-Team FORCE RLS', async (t) => {
  const runtime = new URL(required('DATABASE_URL'))
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Private keys ${randomUUID()}` } })
  const human = await fixture.user.create({ data: { email: `${randomUUID()}@private-keys.invalid`,
    displayName: 'Local fixture' } })
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name,
    organizationId: org.id } })))
  const sessions = await Promise.all(teams.map((team) => fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })))
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1)
    return { organizationId: org.id, teamId: teams[proof]!.id, principalId: human.id, principalKind: 'user',
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: sessions[proof]!.id, authorityFence: '0',
      externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const scoped = async <T>(proof: number, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), body)
  const db = getPrismaClient({ connectionLimit: 2 })
  const native = createScopedPgPool(runtime.toString(), { max: 1 })
  const eventKey = `shared-event:${randomUUID()}`
  const sealed = await fixture.userAlert.create({ data: {
    organizationId: org.id, teamId: teams[0]!.id, userId: human.id, kind: 'mention', eventKey,
  } })
  const alerts: string[] = []
  const projects: string[] = []
  const messages: string[] = []
  try {
    await t.test('every actual unique index has its closed retained or replacement contract', async () => {
      type IndexContract = { table: string; index: string; columns: string[];
        replacement?: { index: string; columns: string[] }[] }
      const historic = JSON.parse(readFileSync(new URL('../scripts/natural-key-coverage.json', import.meta.url),
        'utf8')) as IndexContract[]
      assert.equal(historic.length, 702)
      const extension = JSON.parse(readFileSync(
        new URL('../scripts/crm-unique-index-coverage.json', import.meta.url), 'utf8',
      )) as IndexContract[]
      assert.equal(extension.length, 16)
      const additional = ['subscription-restriction-unique-index-coverage.json', 'mcp-recovery-unique-index-coverage.json']
        .flatMap((file) => JSON.parse(readFileSync(new URL(`../scripts/${file}`, import.meta.url), 'utf8')) as IndexContract[])
      assert.equal(additional.length, 6)
      const learning = JSON.parse(readFileSync(
        new URL('../scripts/learning-unique-index-coverage.json', import.meta.url), 'utf8',
      )) as IndexContract[]
      assert.equal(learning.length, 20)
      const contracts = [...historic, ...extension, ...additional, ...learning]
      const expected = contracts.flatMap((item) => item.replacement
        ? item.replacement.map((replacement) => ({
          table: item.table, index: replacement.index, columns: replacement.columns,
        }))
        : [{ table: item.table, index: item.index, columns: item.columns }])
      const actual = await fixture.$queryRawUnsafe<{ table: string; index: string; columns: string[] }[]>(`
        SELECT t.relname AS "table",i.relname AS "index",ARRAY(SELECT a.attname::text
          FROM unnest(x.indkey) WITH ORDINALITY k(attnum,ord)
          JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.attnum
          WHERE k.ord<=x.indnkeyatts ORDER BY k.ord) AS columns
        FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_class t ON t.oid=x.indrelid
        JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND x.indisunique`)
      const ordered = (items: typeof actual) => items.sort((left, right) => left.index.localeCompare(right.index))
      assert.deepEqual(ordered(actual), ordered(expected))
    })
    for (const proof of [0, 1]) await scoped(proof, async () => {
      const project = await db.project.create({ data: { organizationId: org.id, name: 'Own project' } })
      projects.push(project.id)
      const channel = await db.channel.create({ data: { organizationId: org.id, teamId: teams[proof]!.id,
        projectId: project.id, label: 'Own room', slug: randomUUID() } })
      await db.channelMember.create({ data: { channelId: channel.id, userId: human.id } })
      const thread = await db.thread.create({ data: { channelId: channel.id } })
      const message = await db.message.create({ data: {
        threadId: thread.id, userId: human.id, role: 'user', content: 'Own source message',
      } })
      messages.push(message.id)
    })
    const alertWhere = (proof: number, key = eventKey) => ({ organizationId_teamId_userId_eventKey: {
      organizationId: org.id, teamId: teams[proof]!.id, userId: human.id, eventKey: key,
    } })
    const alertData = (proof: number, key = eventKey) => ({ organizationId: org.id, teamId: teams[proof]!.id,
      userId: human.id, kind: 'mention' as const, eventKey: key, messageId: messages[proof]! })
    await t.test('identical recipient event keys and sealed predecessors cannot suppress another Team', async () => {
      for (const proof of [0, 1]) await scoped(proof, async () => {
        const row = await db.userAlert.upsert({ where: alertWhere(proof), create: alertData(proof), update: {},
          select: { id: true, teamId: true, message: { select: { content: true } } } })
        assert.equal(row.teamId, teams[proof]!.id)
        assert.equal(row.message?.content, 'Own source message')
        alerts.push(row.id)
        assert.notEqual(row.id, sealed.id)
        assert.equal(await db.userAlert.findUnique({ where: { id: sealed.id } }), null)
        await assert.rejects(db.userAlert.create({ data: alertData(proof) }))
      })
      assert.notEqual(alerts[0], alerts[1])
      assert.equal((await fixture.userAlert.findUniqueOrThrow({ where: { id: sealed.id } })).readAt, null)
      assert.equal((await fixture.userAlert.findUniqueOrThrow({ where: { id: sealed.id } })).isolationState, 'sealed')
    })
    await t.test('own updates preserve select/omit and same-scope nested callback semantics', async () => {
      await scoped(0, async () => {
        const readAt = new Date()
        const row = await db.$transaction(async () => db.$transaction(async (nested) => nested.userAlert.upsert({
          where: alertWhere(0), create: alertData(0), update: { readAt }, omit: { metadata: true },
        })))
        assert.equal(row.id, alerts[0])
        assert.equal(row.readAt?.getTime(), readAt.getTime())
        assert.equal('metadata' in row, false)
        const key = `rollback:${randomUUID()}`
        await assert.rejects(db.$transaction(async (tx) => {
          await tx.userAlert.upsert({ where: alertWhere(0, key), create: alertData(0, key), update: {} })
          throw new Error('Fixture rollback')
        }), /Fixture rollback/)
        assert.equal(await db.userAlert.findUnique({ where: alertWhere(0, key) }), null)
      })
    })
    await t.test('concurrent same-Team partial-key upserts commit one row without lost updates', async () => {
      const clientId = randomUUID()
      const where = { organizationId_teamId_userId_clientId: {
        organizationId: org.id, teamId: teams[0]!.id, userId: human.id, clientId,
      } }
      await Promise.all([0, 1].map(() => scoped(0, async () => db.userPushSurfacePresence.upsert({ where,
        create: { organizationId: org.id, userId: human.id, clientId, heartbeatSequence: 1n, lastSeenAt: new Date() },
        update: { heartbeatSequence: { increment: 1n } },
      }))))
      await scoped(0, async () => {
        assert.equal((await db.userPushSurfacePresence.findUniqueOrThrow({ where })).heartbeatSequence, 2n)
        assert.equal(await db.userPushSurfacePresence.count({ where: { clientId } }), 1)
      })
      await scoped(1, async () => {
        assert.equal(await db.userPushSurfacePresence.count({ where: { clientId } }), 0)
        const row = await db.userPushSurfacePresence.create({ data: {
          organizationId: org.id, userId: human.id, clientId, heartbeatSequence: 1n, lastSeenAt: new Date(),
        } })
        assert.equal(row.teamId, teams[1]!.id)
      })
    })
    await t.test('native writes share private key isolation and reject sibling ownership/references', async () => {
      for (const proof of [0, 1]) await scoped(proof, async () => {
        const result = await native.query('SELECT id FROM user_alerts WHERE event_key=$1', [eventKey])
        assert.deepEqual(result.rows, [{ id: alerts[proof] }])
        await assert.rejects(native.query(`INSERT INTO user_alerts
          (id,organization_id,team_id,user_id,kind,event_key,message_id) VALUES($1,$2,$3,$4,'mention',$5,$6)`,
        [randomUUID(), org.id, teams[1 - proof]!.id, human.id, randomUUID(), messages[proof]]))
        await assert.rejects(async () => await db.userAlert.upsert({ where: alertWhere(proof),
          create: alertData(1 - proof), update: {} }))
        await assert.rejects(db.userAlert.update({ where: { id: alerts[proof]! },
          data: { messageId: messages[1 - proof]! } }))
        assert.equal(await db.userAlert.findUnique({ where: { id: alerts[1 - proof]! } }), null)
      })
    })
    await t.test('private browser, mailbox and person settings retain canonical Team plus subject', async () => {
      for (const proof of [0, 1]) await scoped(proof, async () => {
        const browser = await db.cloudBrowserConnection.create({ data: { organizationId: org.id,
          scope: 'user', userId: human.id, createdByUserId: human.id, apiKeyRef: `fixture-${randomUUID()}` } })
        assert.equal(browser.teamId, teams[proof]!.id)
        const mailbox = await db.mailboxConnection.create({ data: { organizationId: org.id, ownerUserId: human.id,
          label: 'Own mailbox', address: 'same@fixture.invalid', imapHost: 'imap.fixture.invalid', imapPort: 993,
          smtpHost: 'smtp.fixture.invalid', smtpPort: 465, username: 'own', createdByUserId: human.id } })
        assert.equal(mailbox.teamId, teams[proof]!.id)
        const setting = await db.scopedSetting.create({ data: { organizationId: org.id,
          scope: 'user', userId: human.id, key: 'calls.provider', value: 'livekit', updatedByUserId: human.id } })
        assert.equal(setting.teamId, teams[proof]!.id)
        await assert.rejects(db.scopedSetting.create({ data: { organizationId: org.id, scope: 'user',
          userId: human.id, key: 'calls.provider', value: 'livekit', updatedByUserId: human.id } }))
        await assert.rejects(native.query(`UPDATE scoped_settings SET data_kind='ORG_ACCESS_SETTING',
          scope='organization',team_id=NULL,user_id=NULL WHERE id=$1`, [setting.id]))
      })
    })
  } finally {
    await native.end()
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
