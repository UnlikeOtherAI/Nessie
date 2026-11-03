import {
  emptyOutreachSkipped,
  type CommsContactList,
  type CommsEndpoint,
  type MessageTemplate,
  type OutreachBatch,
  type OutreachRecipient,
  type OutreachRecipientState,
} from '@nessie/schemas'

/**
 * Clients › Outreach's fixture data, in the contract's own shapes
 * (`@nessie/schemas` `outreach.ts`) and deterministic, so a picture is the same
 * picture tomorrow. The words are a café's, in Czech, German and English, with
 * slang and misspellings, because outreach goes to people as they are.
 */

export const NOW = Date.parse('2026-11-03T10:00:00.000Z')
export const NOW_ISO = new Date(NOW).toISOString()
export const TEAM = { id: '10000000-0000-4000-8000-000000000001', name: 'Acme Coffee' }
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString()
export const id = (group: string, serial: number): string =>
  `${group}0000000-0000-4000-8000-${String(serial).padStart(12, '0')}`

export const RECORD_ID = 'hubspot-501'
export const CONVERSATION_ID = id('9', 1)

const endpoint = (serial: number, provider: CommsEndpoint['provider'], label: string, address: string): CommsEndpoint => ({
  activatedAt: at(60 * 24 * 90), address, canDisconnect: false, canManage: true, canManageAgents: true, canRead: true,
  canReply: true, canSync: true, commentsAllowed: false, connection: null, health: 'healthy', historyComplete: true,
  historyTruncated: false, id: id('5', serial), label, lastSyncAttemptAt: null, lastSyncedAt: null,
  mailboxConnectionId: null, provider, repliesEnabled: true, roomChannelId: null, status: 'active',
  syncHealthCode: 'healthy', teamId: TEAM.id,
} as CommsEndpoint)

export const ENDPOINTS: CommsEndpoint[] = [
  endpoint(1, 'sms', 'Shop line', '+420 777 000 111'),
  endpoint(2, 'email', 'Hello', 'hello@acmecoffee.cz'),
  endpoint(3, 'whatsapp', 'Acme WhatsApp', '+420 777 000 222'),
]

export const LISTS: CommsContactList[] = [
  { consentRequired: false, count: 1840, createdAt: at(60 * 24 * 200), id: id('6', 1), name: 'Regulars' },
  { consentRequired: false, count: 42, createdAt: at(60 * 24 * 3), id: id('6', 2), name: 'Saturday bookings' },
]

const template = (serial: number, name: string, channel: 'email' | 'sms' | 'whatsapp', body: string): MessageTemplate => ({
  archivedAt: null, createdAt: at(60 * 24 * 30), defaultLanguage: 'en', id: id('7', serial),
  mergeFields: [{ key: 'first_name', label: 'First name', source: 'contact:first_name' }], name,
  purpose: 'service', updatedAt: at(60 * 24 * 2),
  variants: [{ approvalState: channel === 'whatsapp' ? 'approved' : 'not_required', body, channel,
    decidedAt: null, id: id('8', serial), language: 'en', parameterOrder: [], providerCategory: null,
    providerTemplateId: null, rejectionReason: null, revision: 1, subject: channel === 'email' ? name : null,
    submittedAt: null, updatedAt: at(60 * 24 * 2) }],
})

export const TEMPLATES: MessageTemplate[] = [
  template(1, 'Closed today', 'sms', 'Hi {{first_name}}, we are closed today. See you tomorrow!'),
  template(2, 'Table ready', 'whatsapp', 'Hi {{first_name}}, your table is ready.'),
  template(3, 'Monthly hello', 'email', 'Hi {{first_name}}, here is what is new this month.'),
]

const counts = (patch: Partial<OutreachBatch['counts']> = {}): OutreachBatch['counts'] => ({
  failed: 0, pending: 0, recipients: 0, replied: 0, sent: 0, skipped: 0, unknown: 0, ...patch,
})

const base = (serial: number, patch: Partial<OutreachBatch>): OutreachBatch => {
  const channel = patch.channel ?? 'sms'
  const ep = ENDPOINTS.find((row) => row.provider === channel)!
  return {
    approvalId: null, audience: { kind: 'list', listId: LISTS[1]!.id },
    audienceProgress: { looked: 0, recipients: 0, skipped: emptyOutreachSkipped(), state: 'none', total: 0 },
    body: '', cancelRequested: false, channel, completedAt: null, counts: counts(), createdAt: at(60 * 24 * serial),
    endpoint: { address: ep.address, id: ep.id, label: ep.label }, estimate: null, fields: {}, id: id('4', serial),
    name: '', paused: null, proposedByAgentId: null, purpose: 'service', renderings: [], revision: 1,
    scheduledFor: null, sentAt: null, sourceLanguage: 'cs', status: 'draft', subject: null, templateId: null,
    translate: false, updatedAt: at(60 * serial), ...patch,
  }
}

export const BATCH = {
  draft: id('4', 1), proposed: id('4', 2), scheduled: id('4', 3), sending: id('4', 4), paused: id('4', 5),
  sent: id('4', 6), cancelled: id('4', 7),
}

export const seedBatches = (): OutreachBatch[] => [
  base(1, { body: 'Dobrý den {{first_name}}, v sobotu 8. 11. máme kvůli inventuře zavřeno. Děkujeme za pochopení!',
    name: 'Saturday closure', translate: true }),
  base(2, { audience: { kind: 'list', listId: LISTS[0]!.id }, body: 'Hi {{first_name}}, our winter menu is here: '
    + 'spiced latte, gingerbread & a propper hot choc. Come try it 😊', channel: 'email', name: 'Winter menu',
    proposedByAgentId: id('3', 1), purpose: 'marketing', sourceLanguage: 'en', status: 'proposed',
    subject: 'Winter menu is here' }),
  base(3, { body: 'Hey {{first_name}}! Black Friday = 2 for 1 on beans, sat only. no joke', counts: counts({
    pending: 1204, recipients: 1204 }), name: 'Black Friday beans', purpose: 'marketing', scheduledFor: '2026-11-28T07:00:00.000Z',
  sourceLanguage: 'en', status: 'approved' }),
  base(4, { body: 'Hallo {{first_name}}, ab Dezember haben wir sonntags geöffnet.', counts: counts({ pending: 80,
    recipients: 120, sent: 38, failed: 2 }), name: 'Christmas opening hours', sentAt: at(12), sourceLanguage: 'de',
  status: 'sending' }),
  base(5, { body: 'Ahoj {{first_name}}, ve čtvrtek ochutnávka nových káv. Přijď!', counts: counts({ pending: 21,
    recipients: 60, sent: 39 }), name: 'Tasting evening', paused: { reason: 'credits', until: null }, purpose: 'marketing',
  sentAt: at(90), status: 'paused' }),
  base(6, { body: 'Hi {{first_name}}, October news from Acme Coffee.', channel: 'email', completedAt: at(60 * 24 * 7),
    counts: counts({ failed: 3, recipients: 400, replied: 24, sent: 380, skipped: 16, unknown: 1 }),
    name: 'October news', purpose: 'marketing', sentAt: at(60 * 24 * 7 + 30), sourceLanguage: 'en', status: 'sent',
    subject: 'October at Acme' }),
  base(7, { body: 'Test', name: 'Wrong list, cancelled', status: 'cancelled' }),
]

const PEOPLE = [
  ['Jana Nováková', 'cs'], ['Petr Svoboda', 'cs'], ['Jonas Müller', 'de'], ['Lea Schmidt', 'de'],
  ['Emma Brown', 'en'], ['Tomáš Dvořák', 'cs'], ['Sophie Wagner', 'de'], ['Olivia Smith', 'en'],
] as const

const STATES: OutreachRecipientState[] = ['sent', 'sent', 'sent', 'failed', 'unknown', 'skipped', 'sent', 'pending']

/** A batch's recipients, the same rows on every run; the sending batch's tail still waits. */
export const recipientsOf = (batch: OutreachBatch): OutreachRecipient[] => {
  const total = Math.min(batch.counts.recipients, 120)
  return Array.from({ length: total }, (_, index) => {
    const [name, language] = PEOPLE[index % PEOPLE.length]!
    const state: OutreachRecipientState = batch.status === 'sent' && STATES[index % STATES.length] === 'pending'
      ? 'sent' : batch.status === 'approved' ? 'pending' : STATES[index % STATES.length]!
    const email = batch.channel === 'email'
    return {
      address: email ? `${name.split(' ')[0]!.toLowerCase()}.${index}@example.cz` : `+420 601 ${String(100000 + index)}`,
      contactId: index % 3 === 0 ? id('2', index + 1) : null,
      conversationId: state === 'sent' || state === 'unknown' ? id('9', index + 1) : null,
      failure: state === 'failed' ? 'TWILIO_30006' : null, id: id('b', batch.counts.recipients * 1000 + index),
      language, messageId: state === 'sent' ? id('c', index + 1) : null, name,
      record: null, sentAt: state === 'sent' ? at(10 + index) : null,
      skipReason: state === 'skipped' ? (index % 2 === 0 ? 'opted_out' : 'too_recent') : null, state,
    }
  })
}
