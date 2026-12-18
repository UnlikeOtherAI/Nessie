import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'

// Run on the isolated fixture DB host. Collect admissions without using the
// worker observer's list of started run IDs to select the records.
const [scopeFile, outputFile] = process.argv.slice(2)
assert.ok(scopeFile && outputFile, 'Expected a frozen scope file and a new evidence filename')
const scopeBytes = readFileSync(scopeFile)
const scope = JSON.parse(scopeBytes)
const address = new URL(process.env.DATABASE_URL)
assert.ok(['postgres:', 'postgresql:'].includes(address.protocol) &&
  ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname) &&
  !address.searchParams.has('host'), 'Run against the local test database')
assert.equal(decodeURIComponent(address.pathname.slice(1)), scope.database)
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
assert.ok([scope.teamId, scope.organizationId].every(id => uuid.test(id)))
assert.ok(Array.isArray(scope.channelIds) && scope.channelIds.length > 0 &&
  scope.channelIds.every(id => uuid.test(id)) && new Set(scope.channelIds).size === scope.channelIds.length)
const start = new Date(scope.start)
const end = new Date(scope.end)
assert.ok(start.getTime() < end.getTime(), 'Expected a finite observation interval')
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(scope.sourceRevision, sourceRevision, 'The collector and the frozen case must use the same checkout')

const db = new PrismaClient()
try {
  const records = await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    // Run timestamps store UTC without a zone, while Prisma binds Dates with a zone.
    await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`
    const [clock] = await tx.$queryRaw`SELECT now() AS instant`
    assert.ok(end <= clock.instant, 'The collection interval is still open on the database clock')
    const channels = await tx.channel.findMany({ where: { organizationId: scope.organizationId,
      id: { in: scope.channelIds }, AND: [channelInTeamWhere(scope.teamId, null)] }, select: { id: true } })
    assert.equal(channels.length, scope.channelIds.length, 'Fixture channels do not all belong to the specified team')
    const ids = Prisma.join(channels.map(row => Prisma.sql`${row.id}::uuid`))
    return tx.$queryRaw(Prisma.sql`
      SELECT r.id AS "runId", r.created_at AS "createdAt", r.agent_id AS "agentId", r.thread_id AS "threadId",
        r.trigger_id AS "triggerId", r.trigger_delivery_id AS "deliveryId",
        r.authorization_origin #>> '{actor,actorType}' AS "actorType",
        r.authorization_origin #>> '{actor,actorId}' AS "actorId",
        r.authorization_origin #>> '{actionContext,effectiveUserId}' AS "effectiveUserId",
        r.authorization_origin #>> '{actionContext,uoaIdentity,subject}' AS "originUoaSubject",
        r.authorization_origin #>> '{tenant,organizationId}' AS "originOrganizationId",
        r.authorization_origin #>> '{tenant,teamId}' AS "originTeamId",
        p.verified AS "admissionVerified", p.trigger_delivery_ids AS "contributingDeliveries",
        p.nested_lineage->>'rootTriggerId' AS "nestedRootTriggerId",
        p.nested_lineage->>'parentTriggerId' AS "nestedParentTriggerId",
        p.nested_lineage->>'responsibleSubject' AS "nestedResponsibleSubject",
        d.source AS "deliverySource", d.launch_revision AS "admittedRevision",
        t.launch_revision AS "currentRevision", d.payload->>'kind' AS "deliveryKind",
        t.config->>'authorUserId' AS "triggerConfiguredBy",
        CASE WHEN d.source LIKE 'event:%' AND jsonb_typeof(d.event_publisher) = 'object' THEN
          jsonb_strip_nulls(jsonb_build_object(
            'userId', d.event_publisher->>'userId',
            'organizationId', d.event_publisher->>'organizationId',
            'teamId', d.event_publisher->>'teamId',
            'requestId', d.event_publisher->>'requestId',
            'queueJobId', d.event_publisher->>'queueJobId',
            'uoaIdentity', CASE WHEN jsonb_typeof(d.event_publisher->'uoaIdentity') = 'object' THEN
              jsonb_build_object(
                'subject', d.event_publisher #>> '{uoaIdentity,subject}',
                'organizationId', d.event_publisher #>> '{uoaIdentity,organizationId}',
                'teamId', d.event_publisher #>> '{uoaIdentity,teamId}'
              ) END
          )) END AS "eventPublisher",
        CASE WHEN event_job.id IS NOT NULL THEN jsonb_build_object(
          'queueJobId', event_job.id, 'topic', event_job.topic,
          'source', event_job.payload->>'source', 'triggerId', d.trigger_id, 'deliveryId', d.id,
          'publisherRequestId', event_job.payload #>> '{actorContext,actionContext,requestId}'
        ) END AS "eventDispatch",
        d.manual_authority #>> '{invokerOrigin,userId}' AS "manualInvokerId",
        d.manual_authority #>> '{invokerOrigin,uoaIdentity,subject}' AS "manualInvokerSubject",
        d.manual_authority ->> 'agentId' AS "manualExecutionAgentId",
        d.manual_authority ->> 'configuredByUserId' AS "manualConfiguredBy",
        d.manual_authority #>> '{authorizerOrigin,userId}' AS "manualAuthorizerId",
        CASE WHEN d.source = 'explicit_human_start' THEN d.payload->>'actorId' END AS "explicitInvokerId",
        CASE WHEN d.source = 'explicit_human_start' THEN d.payload->>'uoaSubject' END AS "explicitUoaSubject"
      FROM runs r JOIN threads th ON th.id = r.thread_id
      LEFT JOIN independent_run_admission_receipts p ON p.run_id = r.id
      LEFT JOIN agent_trigger_deliveries d ON d.id = r.trigger_delivery_id
      LEFT JOIN agent_triggers t ON t.id = r.trigger_id
      LEFT JOIN queue_jobs event_job ON event_job.id = (d.event_publisher->>'queueJobId')::uuid
        AND event_job.topic = 'trigger.event.dispatch' AND event_job.payload->>'source' = d.source
      WHERE th.channel_id IN (${ids}) AND r.created_at >= ${start} AND r.created_at < ${end}
      ORDER BY r.created_at, r.id
    `)
  }, { isolationLevel: 'RepeatableRead' })
  const packet = { sourceRevision, scopeSha256: createHash('sha256').update(scopeBytes).digest('hex'),
    collectedAt: new Date().toISOString(), records }
  writeFileSync(outputFile, JSON.stringify(packet, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  console.log('Captured ' + records.length + ' run rows for independent admission matching')
} finally {
  await db.$disconnect()
}
