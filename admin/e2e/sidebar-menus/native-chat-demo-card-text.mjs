import { channels, ids } from './fixtures.mjs'

const general = channels.find(room => room.id === ids.general)
const id = '00000001-0000-4000-8000-000000000401'
const basicCatalog = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const delivery = { topic: 'Demo delivery', previousDay: 'Thursday', newDay: 'Friday', actionRequired: false }
const cardTextPresentation = {
  version: 1, cards: [{ title: delivery.topic, fields: [
    { label: 'Previous day', value: delivery.previousDay },
    { label: 'New day', value: delivery.newDay },
    { label: 'Action required', value: delivery.actionRequired },
  ] }],
}

export const futureCardMessage = {
  id, channelId: general.id, threadId: general.defaultThreadId, role: 'assistant', agentId: ids.cto,
  content: '', createdAt: '2026-11-25T10:02:00Z', attachmentCount: 0, metadata: { cardTextPresentation },
  chatSurface: { version: '1.0', createSurface: {
    catalogId: 'nessie.works:chat/v1', surfaceId: 'message/' + id,
    components: [
      { id: 'root', component: 'Column', '@catalogId': basicCatalog, children: ['FutureWidget'] },
      { id: 'FutureWidget', component: 'FutureWidget', source: { '@path': '/source' }, delivery: { '@path': '/delivery' } },
    ],
    dataModel: {
      source: { threadId: general.defaultThreadId, messageId: id },
      delivery,
    },
  } },
}

// Scripted results let the preview exercise the real client request without a model account.
const summaries = new Map([
  ['en', 'The demo delivery moved from Thursday to Friday. No action is needed.'],
  ['cs', 'Ukázková dodávka byla přesunuta ze čtvrtka na pátek. Není třeba nic dělat.'],
])

export function futureCardText(message, language) {
  return message.id === id && message.threadId === general.defaultThreadId ? (summaries.get(language) ?? null) : null
}
