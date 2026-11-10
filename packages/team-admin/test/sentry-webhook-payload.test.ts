import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { SentryWebhookSettingsSchema } from '@nessie/schemas'
import { decodeSentryWebhook, sentryAnalysisKey, sentryTaskId } from '../src/sentry-webhook-payload.js'

const settings = SentryWebhookSettingsSchema.parse({ organizationSlug: 'unlikeotherai', projectId: randomUUID(),
  boardId: randomUUID(), bugTypeId: randomUUID(), routes: [{ projectSlug: 'nessie-server', epicId: randomUUID() }] })
const issue = { id: '123', shortId: 'NESSIE-SERVER-1', title: 'HTTP 404', level: 'error',
  web_url: 'https://unlikeotherai.sentry.io/issues/123/', project: { slug: 'nessie-server' }, count: '12',
  firstSeen: '2026-11-09T10:00:00Z', lastSeen: '2026-11-10T10:00:00Z',
  user: { email: 'private@example.test' }, request: { headers: { authorization: 'private' } } }

test('issue normalization retains bounded source facts and recognizes Sentry regressions', () => {
  const event = decodeSentryWebhook('issue', { action: 'created', data: { issue } }, settings)!
  assert.equal(settings.mode, 'new_issues')
  assert.equal(event.kind, 'issue')
  assert.equal(event.count, 12)
  assert.equal(event.seenAt, '2026-11-10T10:00:00.000Z')
  assert.doesNotMatch(JSON.stringify(event), /private|headers|authorization/)
  assert.equal(decodeSentryWebhook('issue', { action: 'resolved', data: { issue } }, settings), null)
  assert.equal(decodeSentryWebhook('issue', { action: 'unresolved', data: { issue } }, settings), null)
  const regression = decodeSentryWebhook('issue', { action: 'unresolved', data: { issue: { ...issue,
    substatus: 'regressed' } } }, settings)!
  assert.equal(regression.kind, 'regression')
  assert.equal(sentryAnalysisKey('ticket', regression), 'sentry:issue:ticket:regression:2026-11-10')
})

test('every-event mode is explicit and checks organization and project from the provider URL', () => {
  const body = { action: 'created', data: { error: { issue_id: '123', event_id: 'a'.repeat(32),
    title: 'HTTP 404', level: 'error', datetime: '2026-11-10T11:00:00Z', release: { version: 'release-sha' },
    url: 'https://sentry.io/api/0/projects/unlikeotherai/nessie-server/events/' + 'a'.repeat(32) + '/' } } }
  assert.equal(decodeSentryWebhook('error', body, settings), null)
  const event = decodeSentryWebhook('error', body, { ...settings, mode: 'every_event' })!
  assert.equal(event.projectSlug, 'nessie-server')
  assert.equal(event.release, 'release-sha')
  assert.equal(sentryAnalysisKey('ticket', event), 'sentry:issue:ticket:initial')
  assert.throws(() => decodeSentryWebhook('error', { ...body, data: { error: { ...body.data.error,
    url: body.data.error.url.replace('unlikeotherai', 'other') } } }, { ...settings, mode: 'every_event' }))
  assert.throws(() => decodeSentryWebhook('issue', { action: 'created', data: { issue: { ...issue,
    web_url: 'https://unlikeotherai.sentry.io.attacker.test/issues/123/' } } }, settings))
})

test('structural issue identity groups repeats and separates projects, boards and organizations', () => {
  const input = { organizationId: randomUUID(), boardId: settings.boardId,
    sentryOrganization: settings.organizationSlug, projectSlug: 'nessie-server', issueId: '123' }
  const id = sentryTaskId(input)
  assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.equal(sentryTaskId({ ...input }), id)
  for (const patch of [{ organizationId: randomUUID() }, { boardId: randomUUID() },
    { sentryOrganization: 'other' }, { projectSlug: 'nessie-admin' }, { issueId: '124' }]) {
    assert.notEqual(sentryTaskId({ ...input, ...patch }), id)
  }
  assert.equal(SentryWebhookSettingsSchema.safeParse({ ...settings,
    routes: [...settings.routes, settings.routes[0]] }).success, false)
})
