import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'
import {
  NATIVE_CLIENTS_SECTIONS, isNativeClientsRoute, nativeClientsSectionOf, replacesNativeClientsLocation,
} from '../src/navigation/native-clients-routes'

const id = '46b2934f-1352-4474-9c10-4342d986b151'

test('every Clients address belongs to the section that draws it', () => {
  const cases: Array<[string, string | null]> = [
    ['/comms/dashboard', 'dashboard'],
    ['/comms/tasks', 'dashboard'],
    [`/comms/tasks/${id}`, 'dashboard'],
    ['/comms/inbox', 'inbox'],
    [`/comms/conversations/${id}`, 'inbox'],
    [`/comms/conversations/${id}/client`, 'inbox'],
    ['/comms/outbox', 'outbox'],
    [`/comms/outbox/${id}`, 'outbox'],
    ['/comms/customers', 'contacts'],
    [`/comms/customers/${id}`, 'contacts'],
    [`/comms/customers/hubspot/${id}/rec-1`, 'records'],
    ['/compose/clients-contacts', 'addContacts'],
    ['/compose/clients-list', 'addContacts'],
    [`/comms/objects/nessie/${id}`, 'records'],
    [`/comms/objects/nessie/${id}/deals`, 'records'],
    [`/comms/records/nessie/${id}/deals/rec-1`, 'records'],
    [`/comms/profile-model/nessie/${id}`, 'crmSettings'],
    ['/comms/fields/person', 'crmSettings'],
    ['/comms/crm-settings', 'crmSettings'],
    ['/comms/sales-lifecycle', 'crmSettings'],
    ['/comms/businesses', 'businesses'],
    [`/comms/businesses/nessie/${id}/rec-1`, 'businesses'],
    ['/comms/locations', 'businesses'],
    ['/comms/newsletter', 'newsletter'],
    [`/comms/newsletter/campaigns/${id}`, 'newsletter'],
    [`/comms/newsletter/campaigns/${id}/content`, 'newsletterContent'],
    [`/comms/newsletter/forms/${id}`, 'forms'],
    ['/comms/contact-forms', 'forms'],
    [`/comms/contact-forms/${id}`, 'forms'],
    ['/comms/outreach', 'outreach'],
    [`/comms/outreach/batches/${id}`, 'outreach'],
    [`/comms/outreach/templates/${id}`, 'outreach'],
    ['/comms/accounts', 'accounts'],
    [`/comms/accounts/${id}`, 'accounts'],
    [`/comms/accounts/${id}/activity`, 'accounts'],
    [`/comms/accounts/${id}/activity/threads/${id}`, 'accounts'],
    [`/comms/accounts/${id}/activity/threads/${id}/replies/${id}`, 'accounts'],
    ['/comms/accounts/connect', 'connect'],
    ['/compose/clients-channel', 'connect'],
    ['/comms/saved-replies', 'settings'],
    ['/comms/email-tracking', 'settings'],
    ['/comms/translation-settings', 'settings'],
    ['/compose/clients-intro', 'settings'],
    ['/mail', 'mail'],
    [`/mail/google/${id}`, 'mail'],
    [`/mail/google/${id}/threads/${id}`, 'mail'],
    [`/mail/google/${id}/compose`, 'mail'],
    ['/channels/inbox/all', 'connectedMail'],
    [`/channels/inbox/mail/mailbox/${id}?folder=Studio%20reviews`, 'connectedMail'],
    [`/channels/inbox/mail/microsoft/${id}/threads/provider-thread`, 'connectedMail'],
    [`/channels/inbox/mail/gmail/${id}/compose`, 'connectedMail'],
    ['/channels/inbox/mail/compose', 'connectedMail'],
    ['/channels/inbox/mail/gmail/gmail-1', null],
    ['/channels/inbox/threads', null],
    ['/calendar', 'calendarPlan'],
    ['/calendar?tab=shifts&view=week', 'calendarPlan'],
    [`/calendar/events/${id}`, 'calendarPlan'],
    [`/calendar/crews/${id}`, 'calendarPlan'],
    [`/calendar/places/${id}`, 'calendarPlan'],
    [`/calendar/bookables/${id}`, 'calendarPlan'],
    ['/calendar/events', null],
    ['/comms', null],
    ['/channels', null],
    ['/finance', null],
    ['/comms/unknown', null],
    ['/compose/ticket', null],
  ]
  for (const [path, section] of cases) assert.equal(nativeClientsSectionOf(path), section, path)
  assert.equal(nativeClientsSectionOf('/comms/outbox?view=to_review'), 'outbox')
})

test('only the sections the installed build advertises are drawn natively', () => {
  const sections = new Set(['outbox', 'calendarPlan'])
  assert.equal(isNativeClientsRoute('/comms/outbox', sections), true)
  assert.equal(isNativeClientsRoute(`/comms/outbox/${id}`, sections), true)
  assert.equal(isNativeClientsRoute('/calendar', sections), true)
  assert.equal(isNativeClientsRoute(`/calendar/events/${id}`, sections), true)
  // A build from before the calendar had shifts drew only the team's availability.
  assert.equal(isNativeClientsRoute('/calendar', new Set(['calendar'])), false)
  assert.equal(isNativeClientsRoute('/comms/dashboard', sections), false)
  assert.equal(isNativeClientsRoute('/comms/outbox', new Set()), false)
  // Outside an installed shell nothing is advertised.
  assert.equal(isNativeClientsRoute('/comms/outbox'), false)
})

test('a native Clients screen takes its query with it and never a hash', () => {
  const at = (pathname: string, search = '', hash = '') =>
    canPresentNativeChatLocation(pathname, { pathname, search, hash }, 'PUSH', null)
  assert.equal(at('/comms/outbox', '?view=to_review&unsent=1'), true)
  assert.equal(at('/comms/customers', `?view=people&list=${id}`), true)
  assert.equal(at('/comms/outbox', '', '#top'), false)
})

test('Clients edit and picker queries stay native and replace their own history entry', () => {
  for (const [pathname, search] of [
    ['/calendar', '?edit=event-1'],
    [`/comms/records/nessie/${id}/deals/rec-1`, '?reference_scope=company'],
    [`/mail/google/${id}/compose`, '?compose=draft-1'],
    [`/channels/inbox/mail/gmail/${id}`, '?folder=Studio%20reviews'],
  ]) {
    assert.equal(canPresentNativeChatLocation(pathname, { pathname, search, hash: '' }, 'REPLACE', null), true)
    assert.equal(replacesNativeClientsLocation(pathname + '?view=week', pathname + search), true)
  }
  assert.equal(replacesNativeClientsLocation('/comms/outbox', `/comms/outbox/${id}?edit=1`), false)
  assert.equal(replacesNativeClientsLocation('/threads', '/threads?research=new'), false)
})

test('the page and the iOS build use the same section names', () => {
  const swift = readFileSync(
    join(import.meta.dirname, '../../mobile/modules/nessie-chat/ios/Clients/ClientsRoute.swift'), 'utf8')
  const declared = swift.match(/enum ClientsSection[^]*?\n}/)?.[0] ?? ''
  const cases = [...declared.matchAll(/^\s+case (\w+)$/gm)].map(match => match[1])
  assert.deepEqual(cases, [...NATIVE_CLIENTS_SECTIONS])
})

test('the native matchers cover every declared Clients, mail and calendar route', () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')
  const routes = (file: string) => [...read(file).matchAll(/\bpath:\s*'([^']+)'/g)].map(match => match[1])
  const declared = [
    ...routes('../src/router-clients-routes.tsx'),
    ...routes('../src/router.tsx').filter(path => /^\/calendar(?:\/|$)/.test(path) || /^\/mail(?:\/|$)/.test(path)),
  ]
  const swift = read('../../mobile/modules/nessie-chat/ios/Clients/ClientsRoute.swift')
  const patterns = [...swift.matchAll(/\(\.(\w+), "(\/[^"]+)"\),/g)]
  const shape = (path: string) => path.replace(/:\w+/g, ':id')
  assert.deepEqual(
    patterns.map(match => shape(match[2])).filter(path => !path.startsWith('/compose/')).sort(),
    declared.map(shape).sort(),
  )
  for (const [, section, path] of patterns) {
    assert.equal(nativeClientsSectionOf(path.replace(/:\w+/g, id)), section, path)
  }
})
