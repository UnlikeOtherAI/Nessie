import assert from 'node:assert/strict'
import test from 'node:test'
import { WorkflowInstallationRecordSchema, WorkflowConcurrencySchema,
  WorkflowInstallationSelectorSchema } from '../workflow-installation.js'
import { WorkflowRunStatusSchema, WorkflowRunSummarySchema } from '../workflow-run.js'

const id = '70000000-0000-4000-8000-000000000001'
const record = { id, workflowTemplateId: id, workflowTemplateVersion: 1, organizationId: id,
  status: 'active', active: true, createdByActorType: 'user', createdByActorId: id,
  createdAt: '2026-10-16T10:00:00Z', updatedAt: '2026-10-16T10:00:00Z' }

test('installation schema preserves old records, current labels and existing defaults', () => {
  const parsed = WorkflowInstallationRecordSchema.parse(record)
  assert.deepEqual(parsed.concurrency, {})
  assert.deepEqual(parsed.config, {})
  assert.deepEqual(parsed.resolvedBindings, {})
  assert.equal(parsed.workflowTemplateName, undefined)
  assert.equal(parsed.latestRun, undefined)
  assert.equal(WorkflowInstallationRecordSchema.parse({ ...record, workflowTemplateName: 'Morning report' })
    .workflowTemplateName, 'Morning report')
  for (const status of ['draft', 'active', 'paused', 'disabled']) {
    assert.equal(WorkflowInstallationRecordSchema.parse({ ...record, status }).status, status)
  }
  assert.equal(WorkflowInstallationRecordSchema.safeParse({ ...record, status: 'running' }).success, false)
})

test('latest run distinguishes unknown, never-run and a strict status/time summary', () => {
  assert.equal(WorkflowInstallationRecordSchema.parse({ ...record, latestRun: null }).latestRun, null)
  for (const status of WorkflowRunStatusSchema.options) {
    const latestRun = { status, createdAt: record.createdAt }
    assert.deepEqual(WorkflowInstallationRecordSchema.parse({ ...record, latestRun }).latestRun, latestRun)
  }
  assert.equal(WorkflowRunSummarySchema.safeParse({ status: 'active', createdAt: record.createdAt }).success, false)
  assert.equal(WorkflowRunSummarySchema.safeParse({ status: 'completed', createdAt: record.createdAt,
    input: { private: 'not a summary' } }).success, false)
})

test('exact installation selection requires both valid owning identifiers', () => {
  assert.deepEqual(WorkflowInstallationSelectorSchema.parse({ installationId: id, workflowTemplateId: id }),
    { installationId: id, workflowTemplateId: id })
  for (const selector of [{ installationId: id }, { workflowTemplateId: id },
    { installationId: 'invalid', workflowTemplateId: id }, { installationId: id, workflowTemplateId: 'invalid' }]) {
    assert.equal(WorkflowInstallationSelectorSchema.safeParse(selector).success, false)
  }
})

test('installation concurrency retains bounded limits and overlap choices', () => {
  assert.deepEqual(WorkflowConcurrencySchema.parse(undefined), {})
  assert.deepEqual(WorkflowConcurrencySchema.parse({ limit: 100, onOverlap: 'parallel' }),
    { limit: 100, onOverlap: 'parallel' })
  for (const limit of [0, 101, 2.5]) assert.equal(WorkflowConcurrencySchema.safeParse({ limit }).success, false)
  assert.equal(WorkflowConcurrencySchema.safeParse({ onOverlap: 'retry' }).success, false)
})
