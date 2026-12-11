import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { join } from 'node:path'

const out = process.env.MEMBER_PAGE_OUTPUT
assert.ok(out && globalThis[Symbol.for('nessie.test.loopbackOnly')])
const { Pool } = createRequire(import.meta.url)('pg')
const pool = new Pool({ host: '127.0.0.1', database: 'member_page_test', user: 'member_page_observer',
  max: 3, allowExitOnIdle: true, statement_timeout: 10000 })
const sha = value => createHash('sha256').update(value).digest('hex')
async function census(context, pageId) {
  const { tenant, actor } = context.actorContext
  const { rows: [row] } = await pool.query(`SELECT clock_timestamp() AS at, current_user AS observer,
    current_setting('transaction_read_only') AS readonly,
    (SELECT json_agg(json_build_object('seq',e.id::text,'run',e.data->>'runId') ORDER BY e.id)
      FROM thread_stream_events e JOIN threads t ON t.id=e.thread_id JOIN channels c ON c.id=t.channel_id
      WHERE e.event_name='stream.start' AND c.organization_id=$1) AS starts,
    (SELECT json_agg(json_build_object('run',r.id,'thread',r.thread_id,'verified',a.verified,'deliveries',a.trigger_delivery_ids,
      'trigger',r.trigger_id,'delivery',r.trigger_delivery_id,'actor',r.authorization_origin #>> '{actor,actorId}',
      'team',r.authorization_origin #>> '{tenant,teamId}') ORDER BY r.id)
      FROM runs r JOIN threads t ON t.id=r.thread_id JOIN channels c ON c.id=t.channel_id
      LEFT JOIN independent_run_admission_receipts a ON a.run_id=r.id WHERE c.organization_id=$1) AS admissions,
    (SELECT role FROM team_members WHERE user_id=$2 AND team_id=$3) AS role,
    (SELECT json_build_object('space',p.space_id,'page',p.id,'version',v.id,'number',v.version_number,'body',v.body,
      'member',EXISTS(SELECT 1 FROM knowledge_space_members m WHERE m.space_id=p.space_id AND m.user_id=$2))
      FROM knowledge_pages p JOIN knowledge_page_versions v ON v.page_id=p.id WHERE p.id=$4
      ORDER BY v.version_number DESC LIMIT 1) AS placement`, [tenant.organizationId, actor.actorId, tenant.teamId, pageId])
  return row
}
export async function observe(actual, ctx, input) {
  const id = ctx.toolCallId
  assert.ok(id && ctx.run.id === ctx.runContext.run.id)
  const planSha256 = sha(readFileSync(join(out, 'plan.json')))
  const prior = await census(ctx, input.pageId)
  const versions = () => ctx.consumedSources.admittedVersions().filter(v => v.kind === 'knowledge_version')
  const before = versions()
  const result = await actual(ctx, input)
  const retained = versions()
  const basis = ctx.consumedSources.list()
  const after = await census(ctx, input.pageId)
  writeFileSync(join(out, id + '-boundary.json'), JSON.stringify({ id, planSha256, requestId: ctx.actorContext.actionContext.requestId,
    actor: ctx.actorContext.actor.actorId, team: ctx.actorContext.tenant.teamId, run: ctx.run.id,
    thread: ctx.run.threadId, input, before, retained, basis, prior, after, output: result.outputPreview }) + '\n', { flag: 'wx' })
  return result
}
registerHooks({ resolve(specifier, context, nextResolve) {
  const actual = nextResolve(specifier, context)
  if (specifier !== './pa-tools/knowledge.js' || !context.parentURL?.endsWith('/run/pa-tools.ts')) return actual
  const url = JSON.stringify(actual.url)
  const code = `export * from ${url}
    import { runKbPageReadTool as original } from ${url}
    import { observe } from ${JSON.stringify(import.meta.url)}
    export const runKbPageReadTool = (ctx, input) => observe(original, ctx, input)`
  return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true }
} })
