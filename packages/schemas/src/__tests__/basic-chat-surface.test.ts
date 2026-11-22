import assert from 'node:assert/strict'
import test from 'node:test'

import { BASIC_CATALOG_ID, integrationActionHref, readBasicChatSurface, readIntegrationUiCards } from '../basic-chat-surface.js'

const column = { id: 'root', component: 'Column', children: ['headline'] }
const headline = { id: 'headline', component: 'Text', text: { '@path': '/signal' } }
const create = (components: unknown[], surfaceId = 'snapshot') => ({
  version: '1.0', createSurface: { catalogId: BASIC_CATALOG_ID, surfaceId, components, dataModel: { signal: 'Result' } },
})
const result = { kind: 'integration', title: 'Signals', status: 'completed' }

test('mixed results preserve ordered flat cards, unique bounded graphs and surviving historical links', () => {
  const card = { ...result, actions: [
    { label: 'Old', type: 'open_deep_water_research_launcher' },
    { label: 'Report', href: 'https://example.com/report' }, { label: 'Unavailable', href: 'javascript:void(0)' },
  ] }
  const surfaces = Array.from({ length: 5 }, (_, i) => create([column, headline], 'surface' + i))
  const cards = readIntegrationUiCards({ uiCards: [surfaces[0], card, { ...card, kind: 'deep_research' }, ...surfaces] })
  assert.deepEqual(cards, [surfaces[0], { ...result, actions: [
    { label: 'Report', type: 'link', href: 'https://example.com/report' }, { label: 'Unavailable', type: 'link' },
  ] }, ...surfaces.slice(1, 4)])
})

test('malformed, oversized, interactive and foreign graphs leave other results intact', () => {
  const good = create([column, headline])
  const hostile = [
    ...['bad-id', '2nd', 'bad id', 'a'.repeat(65)].map(id =>
      create([{ ...column, children: [id] }, { ...headline, id }])),
    create([column, { ...headline, '@catalogId': BASIC_CATALOG_ID }]),
    create([column]), create([column, headline, headline]), create([column, headline, { ...headline, id: 'orphan' }]),
    create([{ ...column, children: ['root'] }]), create([{ ...column, children: ['headline', 'headline'] }, headline]),
    create([column, { ...headline, text: { '@path': '/missing' } }]),
    create([column, { ...headline, text: { '@call': 'openUrl' } }]),
    create([{ id: 'root', component: 'Button', child: 'headline', action: { event: { name: 'approve' } } }, headline]),
    create([column, { ...headline, text: 'x'.repeat(4001) }]), create(Array(65).fill(headline)),
    { ...good, createSurface: { ...good.createSurface, sendDataModel: true } },
    { ...good, createSurface: { ...good.createSurface, dataModel: { ...good.createSurface.dataModel, constructor: 'bad' } } },
    { ...good, createSurface: { ...good.createSurface, dataModel: Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => ['key' + i, 'x'.repeat(4000)])) } },
    { ...good, createSurface: { ...good.createSurface, catalogId: 'nessie.works:chat/v1' } },
  ]
  for (const invalid of hostile) assert.equal(readBasicChatSurface(invalid), undefined)
  assert.deepEqual(readIntegrationUiCards({ uiCards: [...hostile, result, good] }), [result, good])
})

test('only explicit secure destinations and built-in channel handoff links are actionable', () => {
  for (const href of ['data:text/html,a', 'https:evil.example', '/channels/chat', '//example.com',
    '/\\example.com', ' https://example.com', 'https://user:password@example.com', 'https://exa\nmple.com']) {
    assert.equal(integrationActionHref(href, 'integration'), undefined)
  }
  assert.equal(integrationActionHref('/channels/chat', 'security_review'), '/channels/chat')
  assert.equal(integrationActionHref('/channels/../admin', 'project_board'), undefined)
})
