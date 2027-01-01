import {
  CONTACT_FORM_WORDS,
  ContactFormSchema,
  ContactFormSubmissionSchema,
  type CommsContactList,
  type ContactForm,
  type ContactFormField,
  type ContactFormSubmission,
} from '@nessie/schemas'

import { NOW, SENDERS, TEAM } from './mock-data'
import { personAt } from './mock-recipients'
import type { Scenario } from './mock-state'

/**
 * The team's contact forms and the messages that came in through them, in
 * the contract's own shapes (`@nessie/schemas` `contact-forms.ts`) and
 * deterministic, so a picture is the same picture tomorrow.
 */

const id = (group: string, serial: number): string => `${group}0000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString()

export const CONTACT_FORM = { wholesale: id('c', 2), website: id('c', 1) }
/** A contact form's own lists: the only lists one may fill, because writing in is not agreeing to marketing. */
export const CONTACT_LIST = { enquiries: id('5', 21), wholesale: id('5', 22) }

export const CONTACT_LISTS: CommsContactList[] = [
  { consentRequired: true, count: 214, createdAt: '2026-05-04T09:00:00.000Z', id: CONTACT_LIST.enquiries, name: 'Website contact' },
  { consentRequired: true, count: 9, createdAt: '2026-09-30T09:00:00.000Z', id: CONTACT_LIST.wholesale, name: 'Wholesale enquiries' },
]

const words = CONTACT_FORM_WORDS['en-GB']

const defaults = (): ContactFormField[] => [
  { help: '', kind: 'email', label: words.defaults.email, options: [], propertyKey: 'email', required: true, tag: 'EMAIL' },
  { help: '', kind: 'text', label: words.defaults.firstName, options: [], propertyKey: 'name', required: false, tag: 'FNAME' },
  { help: '', kind: 'text', label: words.defaults.lastName, options: [], propertyKey: 'name', required: false, tag: 'LNAME' },
  { help: '', kind: 'phone', label: words.defaults.phone, options: [], propertyKey: 'phone', required: false, tag: 'PHONE' },
  { help: '', kind: 'textarea', label: words.defaults.message, options: [], propertyKey: null, required: true, tag: 'MESSAGE' },
  { help: '', kind: 'consent', label: words.defaults.consent, options: [], propertyKey: null, required: false, tag: 'MARKETING' },
]

export const contactForms = (): ContactForm[] => [
  ContactFormSchema.parse({
    blocked: null,
    buttonLabel: 'Send',
    challenge: false,
    channel: true,
    counts: { total: 23, unread: 3 },
    createdAt: '2026-05-04T09:00:00.000Z',
    description: 'We answer within one working day.',
    fields: [
      ...defaults().slice(0, 4),
      {
        help: '', kind: 'select', label: 'What is it about?', propertyKey: null, required: true, tag: 'TOPIC',
        options: [{ label: 'An order', value: 'order' }, { label: 'Wholesale', value: 'wholesale' },
          { label: 'Workshops and events', value: 'events' }, { label: 'Something else', value: 'other' }],
      },
      {
        help: '', kind: 'radio', label: 'How should we reply?', propertyKey: null, required: false, tag: 'REPLY',
        options: [{ label: 'By email', value: 'email' }, { label: 'By phone', value: 'phone' }],
      },
      ...defaults().slice(4),
    ],
    id: CONTACT_FORM.website,
    installation: { firstSeenAt: '2026-05-04T10:30:00.000Z', lastSeenAt: at(12), origins: ['https://acmecoffee.co.uk'] },
    language: 'en-GB',
    listId: CONTACT_LIST.enquiries,
    name: 'Website contact',
    notify: SENDERS[0],
    recordIpAddress: true,
    recordLocation: true,
    redirectUrl: null,
    style: 'classic',
    successMessage: '',
    title: 'Write to Acme Coffee',
    updatedAt: at(60 * 24 * 2),
  }),
  ContactFormSchema.parse({
    blocked: null,
    buttonLabel: 'Send enquiry',
    challenge: false,
    channel: true,
    counts: { total: 0, unread: 0 },
    createdAt: '2026-09-30T09:00:00.000Z',
    description: '',
    fields: [
      ...defaults().slice(0, 2),
      { help: '', kind: 'text', label: 'Café or shop name', options: [], propertyKey: 'company', required: true, tag: 'COMPANY' },
      {
        help: 'Tick all that apply', kind: 'checkboxes', label: 'Interested in', propertyKey: null, required: false, tag: 'INTEREST',
        options: [{ label: 'Espresso blends', value: 'espresso' }, { label: 'Single origins', value: 'single' },
          { label: 'Machines and servicing', value: 'machines' }],
      },
      { help: '', kind: 'checkbox', label: 'We already serve specialty coffee', options: [], propertyKey: null, required: false, tag: 'TICK' },
      ...defaults().slice(4),
    ],
    id: CONTACT_FORM.wholesale,
    installation: null,
    language: 'en-GB',
    listId: CONTACT_LIST.wholesale,
    name: 'Wholesale enquiries',
    notify: null,
    recordIpAddress: false,
    recordLocation: false,
    redirectUrl: null,
    style: 'classic',
    successMessage: '',
    title: 'Become a wholesale partner',
    updatedAt: at(60 * 24 * 16),
  }),
]

const MESSAGES = [
  'Hello, my order from last Tuesday has not arrived yet. Could you check where it is?',
  'Do you run barista workshops for small teams? We are six people.',
  'We are opening a café in Brno in March and would love to talk about wholesale.',
  'Can I change the grind on my subscription from espresso to filter?',
  'Is the Ethiopia Guji back in stock soon?',
]

const TOPICS = ['order', 'events', 'wholesale', 'order', 'other']

/** Where messages came from: two places, one that could not be told, and one from before the form recorded it. */
const LOCATIONS = [
  { city: 'London', country: 'GB', region: 'England' },
  { city: 'Brno', country: 'CZ', region: 'South Moravian' },
  { city: null, country: null, region: null },
  null,
]

/** The website form's messages, newest first: three unread, a few asked for marketing. */
export const contactSubmissionsFor = (form: ContactForm): ContactFormSubmission[] => {
  if (form.id !== CONTACT_FORM.website) return []
  return Array.from({ length: form.counts.total }, (_unused, index) => {
    const person = personAt(index + 40)
    const [first = '', last = ''] = person.name.split(' ')
    const marketing = index === 0 ? 'pending' : index === 2 ? 'confirmed' : index === 6 ? 'lapsed' : 'none'
    return ContactFormSubmissionSchema.parse({
      createdAt: at(15 + index * 190),
      email: person.email,
      flags: index === 4 ? ['disposable'] : [],
      formId: form.id,
      id: id('d', index + 1),
      ipAddress: index % LOCATIONS.length === 3 ? null : '203.0.113.24',
      location: LOCATIONS[index % LOCATIONS.length],
      marketing,
      name: person.name,
      pageOrigin: index % 5 === 3 ? null : 'https://acmecoffee.co.uk',
      readAt: index < form.counts.unread ? null : at(10 + index * 180),
      record: index < 2 ? null : { provider: 'deepcrm', recordId: `rec-${index + 100}`, teamKey: TEAM.id },
      source: index % 5 === 3 ? 'page' : 'embed',
      values: {
        EMAIL: person.email, FNAME: first, LNAME: last, MESSAGE: MESSAGES[index % MESSAGES.length],
        ...(index % 3 === 0 ? { PHONE: '+44 20 7946 0' + String(100 + index) } : {}),
        ...(marketing === 'none' ? {} : { MARKETING: 'yes' }),
        REPLY: index % 2 === 0 ? 'email' : 'phone', TOPIC: TOPICS[index % TOPICS.length] ?? 'other',
      },
    })
  })
}

export type ContactState = {
  forms: ContactForm[]
  submissions: Map<string, ContactFormSubmission[]>
}

export const createContactState = (scenario: ReadonlySet<Scenario>): ContactState => {
  const forms = scenario.has('empty') ? [] : contactForms()
  return { forms, submissions: new Map(forms.map((form) => [form.id, contactSubmissionsFor(form)])) }
}
