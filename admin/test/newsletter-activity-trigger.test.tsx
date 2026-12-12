import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NEWSLETTER_ACTIVITY_EVENT, NEWSLETTER_ACTIVITY_INTERNAL_EVENT } from '@nessie/schemas'

import { buildInternalEventConfig } from '../src/components/features/triggers/internal-event-form'
import { internalEventFormFor } from '../src/components/features/triggers/internal-event-forms'
import { NewsletterActivityForm } from '../src/components/features/triggers/internal-event-forms/NewsletterActivityForm'
import { useInternalEventFacts } from '../src/components/features/triggers/internal-event-facts'
import { internalEventDeliveryLine } from '../src/components/features/triggers/internal-event-presentation'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import type { AgentTriggerRecord } from '../src/lib/api-client'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The newsletter follow-up trigger on an agent's Triggers page
// (docs/standards/newsletter.md → "Follow-up"): what it says it listens to,
// its one setting, and how a refused wake reads.

await initializeLocalization()

const trigger = (config: Record<string, unknown>): AgentTriggerRecord => ({
  config, createdAt: new Date(0).toISOString(), enabled: true, id: 'trigger', status: 'active', type: 'event',
  updatedAt: new Date(0).toISOString(),
})

const Facts = ({ record }: { record: AgentTriggerRecord }) => (
  <dl>
    {useInternalEventFacts(record).map((item) => (
      <div key={String(item.label)}><dt>{item.label}</dt><dd>{item.value}</dd></div>
    ))}
  </dl>
)

const factsOf = (record: AgentTriggerRecord): string[] =>
  [...renderToStaticMarkup(<Facts record={record} />).matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)]
    .map((match) => `${match[1]}: ${match[2]}`)

test('the page says which newsletters the agent hears of, not the whole organisation', async () => {
  await i18n.changeLanguage('en-GB')
  const facts = factsOf(trigger({ event: NEWSLETTER_ACTIVITY_EVENT }))
  assert.deepEqual(facts.filter((fact) => !fact.startsWith('What it does')), [
    'Event: Recipients open, click or unsubscribe from a newsletter',
    'Listens to: The newsletters this agent follows up on, chosen in Clients › Newsletter',
    'Threads: One thread per campaign',
  ])
  // Trusted: its wakes are the agent's own work, so the page names no wake limit.
  // Trusted: nothing in a wake was written outside the workspace, so the page does not say it was.
  assert.ok(!facts.some((fact) => fact.startsWith('What it receives')))
  for (const locale of ['en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    await i18n.changeLanguage(locale)
    const listens = factsOf(trigger({ event: NEWSLETTER_ACTIVITY_EVENT }))[2] ?? ''
    assert.match(listens, /›/, `${locale}: ${listens}`)
  }
  await i18n.changeLanguage('en-GB')
})

test('its form is the instructions alone, and posts the arm the server parses', async () => {
  await i18n.changeLanguage('en-GB')
  assert.equal(internalEventFormFor(NEWSLETTER_ACTIVITY_EVENT), NewsletterActivityForm)
  const markup = renderToStaticMarkup(
    <NewsletterActivityForm
      agentId="agent"
      errors={{ instructions: 'Too long.' }}
      onChange={() => undefined}
      values={{ instructions: { general: 'Thank whoever booked a table.' } }}
    />,
  )
  assert.match(markup, /<textarea[^>]*>Thank whoever booked a table\.<\/textarea>/)
  assert.match(markup, /Too long\./)
  assert.equal([...markup.matchAll(/<(input|select|textarea)\b/g)].length, 1)
  const posted = buildInternalEventConfig({
    event: NEWSLETTER_ACTIVITY_EVENT, values: { instructions: { general: 'Thank whoever booked a table.' } },
  })
  assert.deepEqual(posted, { event: NEWSLETTER_ACTIVITY_EVENT, instructions: { general: 'Thank whoever booked a table.' } })
  // No instructions is a trigger all the same: choosing the agent in Newsletter writes none.
  assert.deepEqual(
    buildInternalEventConfig({ event: NEWSLETTER_ACTIVITY_EVENT, values: {} }),
    { event: NEWSLETTER_ACTIVITY_EVENT },
  )
})

test('a wake the former limit refused still reads as a sentence about the campaign', async () => {
  await i18n.changeLanguage('en-GB')
  assert.equal(
    internalEventDeliveryLine({
      event: NEWSLETTER_ACTIVITY_EVENT, subjectKey: 'campaign-1', summary: {}, outcome: 'skipped', skipReason: 'wake_limit',
    }),
    'Woken too often for this campaign; the next wake after the limit covers what arrived meanwhile.',
  )
  assert.equal(NEWSLETTER_ACTIVITY_INTERNAL_EVENT.subjectWakeLimits, undefined)
})
