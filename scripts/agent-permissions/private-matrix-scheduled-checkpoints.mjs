import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'

const productRevision = 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
assert.equal(process.env.NESSIE_PRIVATE_MATRIX, '1')
assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)

const uuid = value => {
  assert.match(value, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
  return "'" + value + "'::uuid"
}

export function wrapArchive(original) {
  const dir = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR
  const port = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DB_PORT
  assert.ok(dir && /^\d{4,5}$/.test(port) && Number(port) > 1024 && Number(port) <= 65535)
  let frozen
  let ref
  return { ...original, save(file, value) {
    const result = original.save(file, value)
    if (file === 'plan.json') {
      const raw = readFileSync(join(process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE, file))
      frozen = JSON.parse(raw)
      assert.equal(digest(raw), result.sha256)
      ref = result
      assert.equal(frozen.sourceRevision, original.sourceRevision)
      assert.equal(frozen.rows.length, 4)
      return result
    }
    const checkpoint = /^(05\.0[2346])-(allow|deny)-(retry-before|recovery-before|admission)\.json$/.exec(file)
    if (!checkpoint) return result
    assert.ok(frozen && ref)
    assert.deepEqual(value.plan, ref)
    const [, entry, state, boundary] = checkpoint
    const rows = frozen.rows.filter(row => row.key.entry === entry)
    assert.equal(rows.length, 1)
    const arm = rows[0].arms.find(arm => arm.state === state)
    assert.deepEqual(value.attempts, arm.attempts)
    const thread = uuid(arm.threadId)
    const channel = uuid(frozen.channelId)
    const sql = `
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT jsonb_build_object(
  'database', current_database(), 'role', current_user, 'readonly', current_setting('transaction_read_only'), 'at', now(),
  'canWrite', EXISTS(SELECT 1 FROM unnest(ARRAY['threads','agent_triggers','agent_trigger_deliveries','runs',
    'independent_run_admission_receipts','run_thread_pending_messages','knowledge_pages','knowledge_space_members']) AS names(name)
    WHERE has_table_privilege(current_user, 'public.' || name, 'INSERT, UPDATE, DELETE, TRUNCATE')),
  'channelId', th.channel_id, 'threadId', th.id,
  'triggers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'type', t.type,
    'configuredBy', t.config->>'authorUserId', 'nextRunAt', t.next_run_at, 'currentRevision', t.launch_revision)), '[]')
    FROM agent_triggers t WHERE t.target_thread_id = th.id),
  'deliveries', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', d.id, 'triggerId', d.trigger_id, 'status', d.status,
    'source', d.source, 'dedupeKey', d.dedupe_key, 'revision', d.launch_revision, 'retryCount', d.retry_count)), '[]')
    FROM agent_trigger_deliveries d JOIN agent_triggers t ON t.id = d.trigger_id WHERE t.target_thread_id = th.id),
  'runs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'agentId', r.agent_id,
    'triggerId', r.trigger_id, 'deliveryId', r.trigger_delivery_id, 'startedAt', r.started_at, 'status', r.status,
    'parentRunId', r.launch_parent_run_id, 'verified', p.verified, 'contributingDeliveries', p.trigger_delivery_ids,
    'nestedRootTriggerId', p.nested_lineage->>'rootTriggerId', 'nestedParentTriggerId', p.nested_lineage->>'parentTriggerId',
    'principal', r.authorization_origin #>> '{actionContext,effectiveUserId}',
    'subject', r.authorization_origin #>> '{actionContext,uoaIdentity,subject}',
    'requestId', r.authorization_origin #>> '{actionContext,requestId}',
    'organizationId', r.authorization_origin #>> '{tenant,organizationId}',
    'teamId', r.authorization_origin #>> '{tenant,teamId}')), '[]')
    FROM runs r LEFT JOIN independent_run_admission_receipts p ON p.run_id = r.id WHERE r.thread_id = th.id),
  'pending', (SELECT COALESCE(jsonb_agg(jsonb_build_object('deliveryId', pending.trigger_delivery_id)), '[]')
    FROM run_thread_pending_messages pending WHERE pending.thread_id = th.id),
  ${arm.attachmentId ? `'version', (SELECT jsonb_build_object('id', v.id, 'pageId', v.page_id,
    'attachmentId', v.attachment_id) FROM knowledge_page_versions v WHERE v.id = ${uuid(arm.fixtureRevision)}
    AND v.page_id = ${uuid(arm.target)} AND v.attachment_id = ${uuid(arm.attachmentId)}),` : ''}
  'spaceGrant', (SELECT member.id FROM knowledge_pages page JOIN knowledge_space_members member ON member.space_id = page.space_id
    WHERE page.id = ${uuid(arm.target)} AND member.user_id = ${uuid(arm.actor)})
) FROM threads th WHERE th.id = ${thread} AND th.channel_id = ${channel};
COMMIT;
`
    const raw = execFileSync(process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_PSQL || 'psql', [
      '-X', '-qAt', '-w', '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer',
      '-d', 'private_trigger_evidence_test', '-v', 'ON_ERROR_STOP=1'], { input: sql, timeout: 25000 })
    const snapshot = JSON.parse(raw)
    assert.equal(snapshot.readonly, 'on')
    assert.equal(snapshot.role, 'admission_observer')
    assert.equal(snapshot.database, 'private_trigger_evidence_test')
    assert.equal(snapshot.canWrite, false)
    assert.equal(snapshot.threadId, arm.threadId)
    if (arm.attachmentId) assert.deepEqual(snapshot.version, {
      id: arm.fixtureRevision, pageId: arm.target, attachmentId: arm.attachmentId,
    })
    const stem = entry + '-' + state + '-' + boundary
    writeFileSync(join(dir, stem + '.sql'), sql, { flag: 'wx', mode: 0o600 })
    writeFileSync(join(dir, stem + '.json'), raw, { flag: 'wx', mode: 0o600 })
    writeFileSync(join(dir, stem + '.scope.json'), JSON.stringify({
      productRevision, fixtureRevision: original.sourceRevision, plan: ref, threadId: arm.threadId,
      attempts: arm.attempts, checkpoint: result, captureSha256: digest(raw), sqlSha256: digest(sql),
    }) + '\n', { flag: 'wx', mode: 0o600 })
    return result
  } }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== './trigger-evidence-archive.js') return nextResolve(specifier, context)
    const resolution = nextResolve(specifier, context)
    if (!resolution.url.endsWith('/worker/test-harness/trigger-evidence-archive.ts')) return resolution
    const actual = resolution.url
    const wrapper = `
      import { wrapArchive } from ${JSON.stringify(import.meta.url)}
      import { openTriggerEvidenceArchive as original } from ${JSON.stringify(actual)}
      export * from ${JSON.stringify(actual)}
      export const openTriggerEvidenceArchive = t => wrapArchive(original(t))
    `
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(wrapper) }
  },
})
