import assert from 'node:assert/strict'

// These witnesses come from separate boundaries. Missing records leave the
// admission open, including deliveries written before publisher capture.
export function mapEventPublisherAdmission({ run, signedPublish, dispatch, freshPublisherScope, freshReaderScope }) {
  const publisher = run.eventPublisher
  if (!publisher || !signedPublish || !dispatch || !freshPublisherScope || !freshReaderScope) return null

  if (!run.admittedRevision || run.admittedRevision !== run.currentRevision) return null
  assert.equal(run.admissionVerified, true)
  assert.equal(run.deliverySource, 'event:' + signedPublish.eventType)
  assert.equal(signedPublish.authenticatedWith, 'session')
  assert.equal(signedPublish.actorType, 'user')
  assert.equal(signedPublish.status, 202)
  assert.equal(signedPublish.accepted, true)
  for (const field of ['userId', 'organizationId', 'teamId', 'requestId']) {
    assert.ok(typeof publisher[field] === 'string' && publisher[field].length, 'Missing publisher ' + field)
    assert.equal(publisher[field], signedPublish[field], 'Publisher differs from the signed event request at ' + field)
  }
  assert.deepEqual(publisher.uoaIdentity ?? null, signedPublish.uoaIdentity ?? null)
  assert.ok(typeof publisher.queueJobId === 'string' && publisher.queueJobId.length, 'Missing publisher queue job ID')
  assert.equal(dispatch.topic, 'trigger.event.dispatch')
  assert.equal(dispatch.queueJobId, publisher.queueJobId)
  assert.equal(dispatch.publisherRequestId, publisher.requestId)
  assert.equal(dispatch.source, run.deliverySource)
  assert.equal(dispatch.triggerId, run.triggerId)
  assert.equal(dispatch.deliveryId, run.deliveryId)

  assert.equal(freshPublisherScope.queueJobId, publisher.queueJobId)
  assert.equal(freshPublisherScope.requestId, publisher.requestId)
  assert.equal(freshPublisherScope.userId, publisher.userId)
  assert.equal(freshPublisherScope.organizationId, publisher.organizationId)
  assert.equal(freshPublisherScope.teamId, publisher.teamId)
  assert.deepEqual(freshPublisherScope.uoaIdentity ?? null, publisher.uoaIdentity ?? null)
  assert.equal(freshPublisherScope.decision, 'allow')

  // The publisher may differ from the saved Trigger author and the live reader.
  // Fresh resource rights are observed under the reader at the protected effect.
  assert.equal(freshReaderScope.runId, run.runId)
  assert.equal(freshReaderScope.deliveryId, run.deliveryId)
  assert.equal(freshReaderScope.userId, run.effectiveUserId)
  assert.equal(freshReaderScope.organizationId, run.originOrganizationId)
  assert.equal(freshReaderScope.teamId, run.originTeamId)
  assert.ok(['allow', 'deny'].includes(freshReaderScope.decision))
  assert.ok(typeof run.triggerConfiguredBy === 'string' && run.triggerConfiguredBy.length, 'Missing Trigger configurator')
  assert.ok(typeof run.effectiveUserId === 'string' && run.effectiveUserId.length, 'Missing effective reader')

  return {
    executionId: run.runId,
    triggerId: run.triggerId,
    occurrenceId: run.deliveryId,
    rootTriggerId: run.nestedRootTriggerId ?? run.triggerId,
    parentTriggerId: run.nestedParentTriggerId ?? null,
    responsible: run.nestedResponsibleSubject ?? run.originUoaSubject ?? run.effectiveUserId,
    configuredBy: run.triggerConfiguredBy,
    invokedBy: publisher.userId,
    source: run.deliverySource,
    principal: run.effectiveUserId,
    eventPublisher: publisher,
  }
}
