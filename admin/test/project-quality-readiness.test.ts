import assert from 'node:assert/strict'
import test from 'node:test'
import type { ProjectQualityCheckItem } from '@nessie/schemas'
import { visibleMissingQualityChecks } from '../src/components/features/projects/project-dashboard-data'

const checks: ProjectQualityCheckItem[] = [
  // It has a card of its own on Overview, so it is never one of these rows.
  { id: 'project_brief', status: 'missing', detectedSources: [], actionHref: '/projects/p1/docs' },
  { id: 'bug_tracking', status: 'connected', detectedSources: ['Linear'], actionHref: '/projects/p1/settings?section=boards' },
  { id: 'crash_reporting', status: 'missing', detectedSources: [], actionHref: '/admin/apps' },
  { id: 'server_monitoring', status: 'dismissed', detectedSources: [], actionHref: '/admin/apps' },
  { id: 'development_playbook', status: 'missing', detectedSources: [], actionHref: '/projects/p1/docs' },
]

test('visibleMissingQualityChecks surfaces only missing checks on software projects', () => {
  const missing = visibleMissingQualityChecks(true, checks)
  assert.deepEqual(missing.map((item) => item.id), ['crash_reporting', 'development_playbook'])
})

test('visibleMissingQualityChecks stays empty on non-software projects and when all checks are addressed', () => {
  assert.deepEqual(visibleMissingQualityChecks(false, checks), [])
  const resolved: ProjectQualityCheckItem[] = checks.map((item) =>
    item.status === 'missing' ? { ...item, status: 'dismissed' } : item,
  )
  assert.deepEqual(visibleMissingQualityChecks(true, resolved), [])
})
