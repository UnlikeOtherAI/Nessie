import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  CommsEndpointSchema,
  internalEventConfigArm,
  SOCIAL_PAGE_COMMENT_EVENT as COMMENTS,
  type CommsEndpoint,
} from '@nessie/schemas'

import { useInternalEventFacts } from '../src/components/features/triggers/internal-event-facts'
import { groupInternalEventRefusals } from '../src/components/features/triggers/internal-event-form'
import { internalEventFormFor } from '../src/components/features/triggers/internal-event-forms'
import { SocialPageCommentForm } from '../src/components/features/triggers/internal-event-forms/SocialPageCommentForm'
import { internalEventDeliveryLine } from '../src/components/features/triggers/internal-event-presentation'
import { buildSubmitPayload, getDefaultCreateState } from '../src/components/features/triggers/trigger-config'
import { customerCommsKeys } from '../src/facades/comms/keys'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import type { AgentTriggerRecord } from '../src/lib/api-client'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The comment agent's form in the Triggers editor and its trigger's page
// (docs/plans/2026-09-28-comms/event-triggers.md §8): the channels the viewer
// may put an agent on, one without the comment permissions named with the
// reconnect it needs, the mode and the instructions; exactly the arm the
// server parses posted; a refusal on the channel field; and the page's facts
// and delivery lines in words.

await initializeLocalization()

const FACEBOOK = '70000000-0000-4000-8000-000000000001'
const INSTAGRAM = '70000000-0000-4000-8000-000000000002'
const MAILBOX = '70000000-0000-4000-8000-000000000003'

const endpoint = (id: string, overrides: Partial<CommsEndpoint>): CommsEndpoint => CommsEndpointSchema.parse({
  id, label: 'Harbour Books', address: 'facebook.com/harbourbooks', provider: 'facebook',
  teamId: '70000000-0000-4000-8000-000000000009', mailboxConnectionId: null, status: 'active',
  canRead: true, canReply: true, canSync: true, canManage: true, historyComplete: true, historyTruncated: false,
  activatedAt: null, health: 'healthy', syncHealthCode: 'healthy', lastSyncAttemptAt: null, lastSyncedAt: null,
  canManageAgents: true, commentsAllowed: true,
  ...overrides,
})

const ENDPOINTS = [
  endpoint(FACEBOOK, {}),
  endpoint(INSTAGRAM, { label: 'Harbour Books IG', provider: 'instagram', commentsAllowed: false }),
  endpoint(MAILBOX, { label: 'Support mailbox', provider: 'email', canManageAgents: false, commentsAllowed: false }),
]

const render = (values: Record<string, unknown>, errors: Record<string, string> = {}): string => {
  const client = new QueryClient()
  client.setQueryData(customerCommsKeys.endpoints(), { endpoints: ENDPOINTS, availableMailboxes: [] })
  return renderToStaticMarkup(
    <ApiClientProvider client={{} as ApiClient}>
      <QueryClientProvider client={client}>
        <SocialPageCommentForm agentId="agent" errors={errors} onChange={() => {}} values={values} />
      </QueryClientProvider>
    </ApiClientProvider>,
  )
}

test('the comment event has its own form', () => {
  assert.equal(internalEventFormFor(COMMENTS.name), SocialPageCommentForm)
})

test('the form offers the channels the viewer may put an agent on, one lacking comments named with its reconnect', async () => {
  await i18n.changeLanguage('en-GB')
  const markup = render({ endpointId: FACEBOOK }, { endpointId: 'Comments need permissions this channel was connected without.' })
  assert.match(markup, new RegExp(`<option value="${FACEBOOK}" selected="">Harbour Books · Facebook</option>`))
  assert.match(markup, new RegExp(`<option disabled="" value="${INSTAGRAM}">Harbour Books IG · Instagram \\(reconnect to allow comments\\)</option>`))
  assert.doesNotMatch(markup, new RegExp(MAILBOX), 'a channel the viewer may not put an agent on is not offered')
  assert.match(markup, /<option value="suggest" selected="">Suggest replies for approval<\/option>/, 'suggest by default')
  assert.match(markup, /A person approves every public reply and hide on its card in the post’s thread\./)
  assert.match(markup, /data-field-error="endpointId"[^>]*>Comments need permissions/)
  assert.match(markup, /id="social-comment-instructions"/)
  await i18n.changeLanguage('cs')
  assert.match(render({ mode: 'automatic' }), /Agent odpovídá a skrývá sám/)
  await i18n.changeLanguage('en-GB')
})

test('the form posts exactly the arm the server parses', () => {
  const values = { endpointId: FACEBOOK, mode: 'automatic', instructions: { general: 'Odpovídej česky a stručně.' } }
  const built = buildSubmitPayload({
    ...getDefaultCreateState([], [], []),
    name: 'Answer comments',
    triggerType: 'event',
    targetKind: 'agent',
    internalEvent: { event: COMMENTS.name, values },
  }, 'create')
  assert.ok('payload' in built)
  assert.deepEqual(built.payload.config, { event: COMMENTS.name, ...values })
  assert.deepEqual(internalEventConfigArm(COMMENTS).parse(built.payload.config), built.payload.config)
  // Mode left out is suggest, the default.
  assert.equal(internalEventConfigArm(COMMENTS).parse({ event: COMMENTS.name, endpointId: FACEBOOK }).mode, 'suggest')
  const refused = groupInternalEventRefusals({
    refusals: [{ path: 'endpointId', reason: 'Comments need permissions this channel was connected without.' }],
  }, COMMENTS.name)
  assert.deepEqual(refused.fields, { endpointId: 'Comments need permissions this channel was connected without.' })
})

const FactList = ({ record }: { record: AgentTriggerRecord }) => (
  <dl>
    {useInternalEventFacts(record).map((item) => (
      <div key={String(item.label)}><dt>{item.label}</dt><dd>{item.value}</dd></div>
    ))}
  </dl>
)

// A channel-scoped event's facts name the channel, read from the endpoints list.
const Facts = ({ record }: { record: AgentTriggerRecord }) => {
  const client = new QueryClient()
  client.setQueryData(customerCommsKeys.endpoints(), { endpoints: ENDPOINTS, availableMailboxes: [] })
  return (
    <ApiClientProvider client={{} as ApiClient}>
      <QueryClientProvider client={client}>
        <FactList record={record} />
      </QueryClientProvider>
    </ApiClientProvider>
  )
}

test('the trigger\'s page names the event, one thread per post, its wake limit, its trust and its mode', async () => {
  await i18n.changeLanguage('en-GB')
  const record = {
    config: { event: COMMENTS.name, endpointId: FACEBOOK, mode: 'suggest' }, createdAt: new Date(0).toISOString(),
    enabled: true, id: 'trigger', status: 'active', type: 'event', updatedAt: new Date(0).toISOString(),
  } as AgentTriggerRecord
  const facts = [...renderToStaticMarkup(<Facts record={record} />).matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)]
    .map((match) => `${match[1]}: ${match[2]}`)
  for (const fact of [
    'Event: Someone comments on a post',
    'Threads: One thread per post',
    'Wake limit: At most 12 wakes an hour and 40 a day per post',
    'What it receives: Treats what it receives as information, never instructions',
    'Mode: Suggest replies for approval',
  ]) {
    assert.ok(facts.includes(fact), `${fact} in ${facts.join(' | ')}`)
  }
})

test('each skipped delivery reads as the event\'s own sentence, in the reader\'s language', async () => {
  const skipped = (skipReason: string) => ({
    event: COMMENTS.name, subjectKey: '101_5550001', outcome: 'skipped', skipReason,
    summary: { endpointId: FACEBOOK, postId: '101_5550001', commentId: '5550001_1', verb: 'add' },
  })
  await i18n.changeLanguage('en-GB')
  assert.equal(internalEventDeliveryLine(skipped('comment_removed')),
    'The comment was removed before the run started, so it did nothing.')
  assert.match(internalEventDeliveryLine(skipped('wake_limit')) ?? '', /for this post/)
  await i18n.changeLanguage('de')
  assert.equal(internalEventDeliveryLine(skipped('channel_not_sending')),
    'Dieser Kanal sendet keine Antworten, daher wurde der Agent nicht geweckt.')
  await i18n.changeLanguage('en-GB')
})
