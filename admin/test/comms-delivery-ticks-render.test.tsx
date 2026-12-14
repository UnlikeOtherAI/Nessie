import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { CommsEndpointProvider, CommsLatestDelivery } from '@nessie/schemas'

import { CommsDeliveryTicks } from '../src/components/features/comms/CommsDeliveryTicks.js'
import type { Language } from '../src/i18n/languages.js'
import { createTestLocalization } from './support/localization-assertions.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// Noon today, so every receipt below is today's and reads as the clock alone.
const noon = new Date()
noon.setHours(12, 0, 0, 0)
const sentAt = noon.toISOString()
const minutesAfter = (minutes: number) => new Date(Date.parse(sentAt) + minutes * 60_000).toISOString()

const render = async (
  delivery: Partial<CommsLatestDelivery>,
  options: { provider?: CommsEndpointProvider; language?: Language } = {},
): Promise<string> => {
  const localeI18n = await createTestLocalization(options.language ?? 'en-US')
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n: localeI18n }, createElement(CommsDeliveryTicks, {
    delivery: { deliveryState: 'sent', deliveredAt: null, readAt: null, ...delivery },
    provider: options.provider ?? 'facebook',
    sentAt,
  })))
}

const timeOf = (iso: string, language = 'en-US') =>
  new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(new Date(iso))

test('one grey tick for a sent reply, titled and spoken with its time', async () => {
  const html = await render({})
  assert.match(html, /data-delivery="sent"/)
  assert.match(html, /lucide-check\b/)
  assert.match(html, /var\(--tx3\)/)
  assert.ok(html.includes(`title="Sent ${timeOf(sentAt)}"`), html)
  assert.ok(html.includes(`<span class="sr-only">Sent ${timeOf(sentAt)}</span>`), html)
})

test('two grey ticks once delivered, two accent ticks once seen', async () => {
  const delivered = await render({ deliveredAt: minutesAfter(1) })
  assert.match(delivered, /data-delivery="delivered"/)
  assert.match(delivered, /lucide-check-check/)
  assert.match(delivered, /var\(--tx3\)/)
  assert.ok(delivered.includes(`Delivered ${timeOf(minutesAfter(1))}`), delivered)
  const seen = await render({ deliveredAt: minutesAfter(1), readAt: minutesAfter(2) })
  assert.match(seen, /data-delivery="read"/)
  assert.match(seen, /lucide-check-check/)
  assert.match(seen, /var\(--accent\)/)
  assert.ok(seen.includes(`Seen ${timeOf(minutesAfter(2))}`), seen)
})

test('an email reply says that email gives no receipt', async () => {
  const html = await render({}, { provider: 'email' })
  assert.ok(html.includes(`Sent ${timeOf(sentAt)} · email gives no delivery receipt`), html)
})

test('a clock while sending, and words for a refused or uncertain send', async () => {
  assert.match(await render({ deliveryState: 'dispatching' }), /lucide-clock[\s\S]*Sending/)
  const failed = await render({ deliveryState: 'failed' })
  assert.match(failed, /lucide-circle-alert/)
  assert.match(failed, /var\(--danger-text\)/)
  assert.match(failed, />Not sent</)
  assert.match(await render({ deliveryState: 'delivery_unknown' }), />Delivery unknown</)
  assert.equal(await render({ deliveryState: null }), '')
})

test('the words follow the reader’s language', async () => {
  assert.ok((await render({ deliveredAt: minutesAfter(1), readAt: minutesAfter(2) }, { language: 'cs' }))
    .includes(`Zobrazeno ${timeOf(minutesAfter(2), 'cs')}`))
  assert.ok((await render({ deliveredAt: minutesAfter(1) }, { language: 'de' }))
    .includes(`Zugestellt ${timeOf(minutesAfter(1), 'de')}`))
})
