import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILD_EVIDENCE_HEADER, BuildWorkerSchema, DevBuildReportSchema, DevBuildSchema } from '@nessie/schemas'
import { legacyBuildReport, wantsBuildEvidence } from '../src/routes/dev-builds.js'

test('old Dev tabs retain their strict report shape until they opt in', () => {
  const taskId = '10000000-0000-4000-8000-000000000001'
  const worker = { id: 'machine', executorId: null, label: 'Build worker', state: 'offline' as const,
    reportedAt: null, visibleBuilds: null, ceiling: null, reserved: null, free: null, advisory: false }
  const report = DevBuildReportSchema.parse({
    status: 'partial', observedAt: 1, workers: [{ ...worker, enrollment: 'offline' }], jobs: [],
    coverage: { taskId, status: 'missing', head: 'a'.repeat(40) }, setupNeed: 'controller',
  })
  const oldSchema = DevBuildReportSchema.omit({ coverage: true, setupNeed: true }).extend({
    workers: BuildWorkerSchema.omit({ enrollment: true }).array(),
    jobs: DevBuildSchema.omit({ revision: true, revisions: true }).array(),
  })
  assert.equal(oldSchema.safeParse(report).success, false)
  assert.deepEqual(oldSchema.parse(legacyBuildReport(report)), {
    status: 'partial', observedAt: 1, workers: [worker], jobs: [],
  })
  assert.equal(wantsBuildEvidence({}), false)
  assert.equal(wantsBuildEvidence({ [BUILD_EVIDENCE_HEADER]: ['1', '1'] }), false)
  assert.equal(wantsBuildEvidence({ [BUILD_EVIDENCE_HEADER]: '1' }), true)
})
