import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

test('production Run writers go through a reviewed admission path', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const sites = execFileSync('git', [
    'grep', '-lEi', '\\.run[[:space:]]*\\.[[:space:]]*(create|upsert)[[:space:]]*[(]|insert into[[:space:]]+"?runs',
    '--', 'api/src', 'worker/src', ':(glob)packages/*/src/**', ':!*.test.ts', ':!*test-fixture.ts',
  ], { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/)
  const direct = 'worker/src/task-sets/admission.ts'
  const existing = new Set([
    'api/src/services/executor-run-launch.ts',
    'api/src/services/integration-handoffs.ts',
    'api/src/services/runs.ts',
    'api/src/services/trigger-dispatch.ts',
    'packages/db/src/thread-serialization.ts',
    'packages/team-admin/src/agent-run-start.ts',
    'packages/team-admin/src/agent-todo-run.ts',
    'packages/team-admin/src/global-agent-brief.ts',
    'packages/team-admin/src/run-resume-core.ts',
    'worker/src/control/agent-email/admitted-wake.ts',
    'worker/src/control/mailbox.ts',
    'worker/src/run/delegation/dispatch.ts',
    'worker/src/run/delegation/return.ts',
    'worker/src/run/execute/continuation.ts',
    'worker/src/run/orchestrate-dispatch.ts',
    'worker/src/run/outcome-jobs/goal-dispatch.ts',
    'worker/src/run/pa-tools/agent-conversation-delivery.ts',
    direct,
  ])
  for (const site of sites) {
    assert.ok(existing.has(site), `Review admission for new Run writer ${site}`)
    const source = readFileSync(join(root, site), 'utf8')
    const write = /\.run\s*\.\s*(?:create|upsert)\s*\(/.exec(source)
    assert.ok(write, site)
    if (site === direct) {
      const beforeRun = source.slice(0, write.index)
      assert.match(beforeRun, /await readTaskSetAttemptOrigin\(tx, set\.id\)\s+if \(!origin\) throw/, site)
      const attempt = source.indexOf('await tx.taskSetAttempt.create(', write.index)
      assert.ok(attempt > write.index, site)
      const permit = /await recordRunAdmission\(tx, runId, origin\.verified, 'task_set_attempt', item\.id\)/
      assert.match(source.slice(write.index, attempt), permit, site)
    } else {
      assert.match(source.slice(write.index),
        /await (?:queue\.)?enqueueRunExecution\(|await \(deps\.enqueue \?\? enqueueRunExecution\)\(/, site)
    }
  }

  const queue = readFileSync(join(root, 'packages/db/src/queue.ts'), 'utf8')
  const execution = queue.slice(queue.indexOf('export const enqueueRunExecution'))
  assert.match(execution, /await assertRunAdmission\([\s\S]*?(?:INSERT INTO queue_jobs|enqueueQueueJob\()/)
  const drain = readFileSync(join(root, 'packages/db/src/thread-serialization.ts'), 'utf8')
  assert.match(drain, /await readPendingRunAdmissions\([\s\S]*?await tx\.run\.create\(/)

  const recoverySites = execFileSync('git', [
    'grep', '-lE', "topic: 'run[.]execute'", '--', 'api/src', 'worker/src', ':(glob)packages/*/src/**', ':!*.test.ts',
  ], { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/)
  for (const site of recoverySites) {
    const source = readFileSync(join(root, site), 'utf8')
    if (!/enqueueQueueJob\([^)]*topic: 'run\.execute'/.test(source)) continue
    assert.match(source, /await assertRunAdmission\([\s\S]*?enqueueQueueJob\([^)]*topic: 'run\.execute'/, site)
  }
})
