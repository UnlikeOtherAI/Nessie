import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AlertRow } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

await initializeTestLocalization()

const missedCall: UserAlertRecord = {
  actorAgentId: null,
  actorDisplayName: 'Alice',
  actorUserId: '11111111-1111-1111-1111-111111111111',
  channelId: '22222222-2222-2222-2222-222222222222',
  channelLabel: 'design',
  createdAt: '2026-08-31T12:00:00.000Z',
  id: '33333333-3333-3333-3333-333333333333',
  kind: 'call_missed',
  knowledgePageId: null,
  messageId: '44444444-4444-4444-4444-444444444444',
  metadata: null,
  projectId: null,
  readAt: null,
  rootMessageId: null,
  taskId: null,
  threadId: null,
  triggerId: null,
}

test('a missed call alert names the call and never claims it was a mention', () => {
  const html = renderToStaticMarkup(createElement(AlertRow, { alert: missedCall }))

  assert.match(html, /Missed call from Alice in design/)
  assert.doesNotMatch(html, /mentioned you/)
})

test('a missed call has an explicit link to its channel message', () => {
  assert.deepEqual(getAlertLink(missedCall), {
    state: { highlightMessageId: missedCall.messageId as string },
    to: `/channels/${missedCall.channelId}`,
  })
})

test('an announcement alert opens its exact post even without a root reference', () => {
  const announcement: UserAlertRecord = {
    ...missedCall,
    kind: 'mention',
    isAnnouncement: true,
    threadId: '55555555-5555-4555-8555-555555555555',
  }
  const html = renderToStaticMarkup(createElement(AlertRow, { alert: announcement }))
  assert.match(html, /Alice posted an announcement in design/)
  // Its own message is the reply root, and `?messageId=` is what the feed
  // jumps to and highlights on arrival (mention-alert-link.test.ts).
  assert.deepEqual(getAlertLink(announcement), {
    to: `/channels/${announcement.channelId}/threads/${announcement.threadId}/replies/${announcement.messageId}`
      + `?messageId=${announcement.messageId}`,
  })
  assert.deepEqual(getAlertLink({ ...announcement, rootMessageId: announcement.messageId }),
    getAlertLink(announcement))
})

test('team invitation alerts name the inviter and expose acceptance', () => {
  const invitation: UserAlertRecord = {
    ...missedCall,
    actorDisplayName: null,
    actorUserId: null,
    channelId: null,
    channelLabel: null,
    kind: 'team_invitation',
    messageId: null,
    metadata: {
      inviteId: 'invite-1',
      invitedBy: 'Grace',
      organizationId: 'uoa-org-1',
      teamId: 'uoa-team-1',
      teamName: 'Research',
    },
  }
  const html = renderToStaticMarkup(createElement(AlertRow, {
    alert: invitation,
    onAcceptInvitation: () => undefined,
  }))

  assert.match(html, /Grace invited you to Research/)
  assert.match(html, />Accept</)

  const withoutInviter = renderToStaticMarkup(createElement(AlertRow, {
    alert: { ...invitation, metadata: { ...invitation.metadata!, invitedBy: undefined } },
  }))
  assert.match(withoutInviter, />You’re invited to Research</)
  assert.doesNotMatch(withoutInviter, /invited you/)
})

test('automatic-membership health alerts name the remedy and exact rule setting', () => {
  const alert: UserAlertRecord = {
    ...missedCall,
    actorDisplayName: null,
    automaticMembershipRuleId: '55555555-5555-4555-8555-555555555555',
    automaticMembershipRuleTeamName: 'Research',
    channelId: null,
    channelLabel: null,
    kind: 'automatic_membership_health',
    messageId: null,
  }
  const html = renderToStaticMarkup(createElement(AlertRow, { alert }))

  assert.match(html, /Automatic access to Research needs reauthorization/)
  assert.deepEqual(getAlertLink(alert), {
    to: '/admin/people?scope=organisation&tab=automatic&automaticMembershipRule=55555555-5555-4555-8555-555555555555',
  })
})

test('local inference health opens the exact owner-only recovery host', () => {
  const alert: UserAlertRecord = {
    ...missedCall,
    actorDisplayName: null,
    channelId: null,
    channelLabel: null,
    kind: 'local_inference_health',
    localInferenceHostId: '55555555-5555-4555-8555-555555555555',
    messageId: null,
  }
  const html = renderToStaticMarkup(createElement(AlertRow, { alert }))

  assert.match(html, /Your local Ollama connection needs attention/)
  assert.deepEqual(getAlertLink(alert), {
    to: '/settings/accounts?tab=ai#local-inference-host-55555555-5555-4555-8555-555555555555',
  })
})
