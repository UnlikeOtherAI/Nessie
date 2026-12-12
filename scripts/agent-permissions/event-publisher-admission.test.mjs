import assert from 'node:assert/strict'
import test from 'node:test'
import { mapEventPublisherAdmission } from './event-publisher-admission.mjs'

function witnesses() {
  const eventPublisher = { userId: 'publisher', organizationId: 'org', teamId: 'team', requestId: 'publish-request',
    queueJobId: 'event-job', uoaIdentity: { subject: 'publisher-subject', organizationId: 'uoa-org', teamId: 'uoa-team' } }
  return {
    run: { runId: 'run', triggerId: 'rule', deliveryId: 'occurrence', deliverySource: 'event:fixture',
      admissionVerified: true, triggerConfiguredBy: 'configurator', effectiveUserId: 'reader',
      admittedRevision: '1', currentRevision: '1', originOrganizationId: 'org', originTeamId: 'team', eventPublisher },
    signedPublish: { ...eventPublisher, eventType: 'fixture', authenticatedWith: 'session', actorType: 'user', status: 202,
      accepted: true },
    dispatch: { topic: 'trigger.event.dispatch', queueJobId: 'event-job', publisherRequestId: 'publish-request',
      source: 'event:fixture', triggerId: 'rule', deliveryId: 'occurrence' },
    freshPublisherScope: { ...eventPublisher, decision: 'allow' },
    freshReaderScope: { runId: 'run', deliveryId: 'occurrence', userId: 'reader', organizationId: 'org', teamId: 'team',
      decision: 'deny' },
  }
}

test('maps publisher, configurator and effective reader as separate principals', () => {
  const result = mapEventPublisherAdmission(witnesses())
  assert.equal(result.invokedBy, 'publisher')
  assert.equal(result.configuredBy, 'configurator')
  assert.equal(result.responsible, 'reader')
  assert.equal(result.principal, 'reader')
  assert.equal(result.occurrenceId, 'occurrence')
  assert.equal(result.eventPublisher.uoaIdentity.subject, 'publisher-subject')
})

test('opens a historical delivery or an observation without all boundary records', () => {
  for (const role of ['signedPublish', 'dispatch', 'freshPublisherScope', 'freshReaderScope']) {
    assert.equal(mapEventPublisherAdmission({ ...witnesses(), [role]: null }), null)
  }
  const records = witnesses()
  records.run.eventPublisher = null
  assert.equal(mapEventPublisherAdmission(records), null)
  const drifted = witnesses()
  drifted.run.currentRevision = '2'
  assert.equal(mapEventPublisherAdmission(drifted), null)
})

test('rejects a mismatched signed publisher, queue occurrence or current reader scope', () => {
  const cases = [
    ['signedPublish', { authenticatedWith: 'agent-token' }],
    ['signedPublish', { actorType: 'agent' }],
    ['signedPublish', { accepted: false }],
    ['signedPublish', { teamId: 'other-team' }],
    ['signedPublish', { requestId: 'different-request' }],
    ['signedPublish', { uoaIdentity: { subject: 'other-subject', organizationId: 'uoa-org', teamId: 'uoa-team' } }],
    ['dispatch', { queueJobId: 'other-job' }],
    ['dispatch', { deliveryId: 'different-occurrence' }],
    ['freshPublisherScope', { decision: 'deny' }],
    ['freshPublisherScope', { userId: 'reader' }],
    ['freshReaderScope', { userId: 'publisher' }],
    ['freshReaderScope', { teamId: 'other-team' }],
  ]
  for (const [role, alteration] of cases) {
    const records = witnesses()
    Object.assign(records[role], alteration)
    assert.throws(() => mapEventPublisherAdmission(records))
  }
})
