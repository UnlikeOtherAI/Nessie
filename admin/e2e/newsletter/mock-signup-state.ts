import {
  NewsletterSignupFormSchema,
  NewsletterSignupSchema,
  type NewsletterSignup,
  type NewsletterSignupForm,
  type NewsletterSignupProperty,
} from '@nessie/schemas'

import { LIST, NOW, SENDERS, TEAM } from './mock-data'
import { personAt } from './mock-recipients'
import type { Scenario } from './mock-state'

/**
 * The team's signup forms and the people who came in through them, in the
 * contract's own shapes (`@nessie/schemas` `newsletter-signup.ts`) and
 * deterministic, so a picture is the same picture tomorrow.
 */

const id = (group: string, serial: number): string => `${group}0000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString()

export const FORM = { blocked: id('8', 3), footer: id('8', 2), website: id('8', 1) }

/** The CRM's properties a field may be written to, as the import offers them for a DeepCRM team. */
export const PROPERTIES: NewsletterSignupProperty[] = [
  { identity: 'email', isName: false, key: 'email', label: 'Email', options: [], type: 'email' },
  { identity: null, isName: true, key: 'name', label: 'Name', options: [], type: 'personal_name' },
  { identity: 'phone', isName: false, key: 'phone', label: 'Phone', options: [], type: 'phone' },
  { identity: null, isName: false, key: 'company', label: 'Company', options: [], type: 'text' },
  { identity: null, isName: false, key: 'city', label: 'City', options: [], type: 'text' },
  {
    identity: null, isName: false, key: 'interest', label: 'Interested in', type: 'enum',
    options: [{ label: 'Beans and brewing', value: 'beans' }, { label: 'Events and workshops', value: 'events' },
      { label: 'Wholesale', value: 'wholesale' }],
  },
]

const EMAIL_FIELD = { help: '', kind: 'email' as const, label: 'Email address', options: [], propertyKey: 'email', required: true, tag: 'EMAIL' }

export const forms = (): NewsletterSignupForm[] => [
  NewsletterSignupFormSchema.parse({
    blocked: null,
    buttonLabel: 'Subscribe',
    challenge: false,
    channel: true,
    counts: { added: 312, blocked: 1, confirmed: 3, pending: 7 },
    createdAt: '2026-04-02T09:00:00.000Z',
    description: 'One email a month: new beans, what is brewing and the odd invitation. No spam, ever.',
    fields: [
      EMAIL_FIELD,
      { help: '', kind: 'text', label: 'First name', options: [], propertyKey: 'name', required: false, tag: 'FNAME' },
      {
        help: 'So we only send what you care about', kind: 'choice', label: 'Interested in', propertyKey: 'interest', required: false,
        tag: 'INTEREST', options: PROPERTIES[5]?.options ?? [],
      },
    ],
    id: FORM.website,
    installation: { firstSeenAt: '2026-04-02T10:12:00.000Z', lastSeenAt: at(4), origins: ['https://acmecoffee.co.uk'] },
    language: 'en-GB',
    listId: LIST.newsletter,
    name: 'Website footer',
    recordIpAddress: true,
    recordLocation: true,
    redirectUrl: null,
    sender: SENDERS[0],
    style: 'classic',
    successMessage: '',
    title: 'Get the Acme Coffee letter',
    updatedAt: at(60 * 24 * 3),
  }),
  NewsletterSignupFormSchema.parse({
    blocked: null,
    buttonLabel: 'Keep me posted',
    challenge: false,
    channel: false,
    counts: { added: 41, blocked: 0, confirmed: 0, pending: 2 },
    createdAt: '2026-09-18T14:30:00.000Z',
    description: '',
    fields: [EMAIL_FIELD],
    id: FORM.footer,
    installation: {
      firstSeenAt: '2026-09-18T15:02:00.000Z', lastSeenAt: at(60 * 5),
      origins: ['https://acmecoffee.cz', 'https://workshop.acmecoffee.cz'],
    },
    language: 'cs',
    listId: LIST.alumni,
    name: 'Workshop page',
    recordIpAddress: false,
    recordLocation: false,
    redirectUrl: 'https://acmecoffee.cz/dekujeme',
    sender: SENDERS[1],
    style: 'horizontal',
    successMessage: 'Díky! Teď už jen potvrďte e-mail.',
    title: 'Novinky z dílny',
    updatedAt: at(60 * 24 * 9),
  }),
  NewsletterSignupFormSchema.parse({
    blocked: 'noSender',
    buttonLabel: 'Subscribe',
    challenge: false,
    channel: false,
    counts: { added: 0, blocked: 0, confirmed: 0, pending: 0 },
    createdAt: at(25),
    description: '',
    fields: [EMAIL_FIELD],
    id: FORM.blocked,
    installation: null,
    language: 'en-GB',
    listId: LIST.tradeFair,
    name: 'Trade fair stand',
    recordIpAddress: false,
    recordLocation: false,
    redirectUrl: null,
    sender: null,
    style: 'classic',
    successMessage: '',
    title: 'Subscribe to our news',
    updatedAt: at(25),
  }),
]

/** One form's people, in the numbers its counts state, newest first. */
export const signupsFor = (form: NewsletterSignupForm): NewsletterSignup[] => {
  const rows: NewsletterSignup[] = []
  const push = (index: number, state: NewsletterSignup['state'], minutesAgo: number, extra: Partial<NewsletterSignup> = {}) => {
    const person = personAt(index + 200)
    const created = at(minutesAgo)
    rows.push(NewsletterSignupSchema.parse({
      addedAt: state === 'added' ? at(minutesAgo - 30) : null,
      blockedCode: state === 'blocked' ? 'approvalRequired' : null,
      confirmationSentAt: at(minutesAgo - 1),
      confirmedAt: state === 'added' || state === 'confirmed' || state === 'blocked' ? at(minutesAgo - 20) : null,
      createdAt: created,
      email: person.email,
      flags: index % 7 === 2 ? ['disposable', 'fast'] : index % 11 === 5 ? ['repeated'] : [],
      formId: form.id,
      id: id('9', index + 1),
      ipAddress: !form.recordIpAddress || index % 4 === 3 ? null : '203.0.113.24',
      location: !form.recordLocation || index % 4 === 3 ? null
        : index % 4 === 2 ? { city: null, country: null, region: null }
          : { city: 'Brno', country: 'CZ', region: 'South Moravian' },
      name: form.fields.some((field) => field.tag === 'FNAME') ? person.name.split(' ')[0] ?? '' : '',
      pageOrigin: index % 3 === 0 ? null : 'acmecoffee.cz',
      record: state === 'added' ? person.record : null,
      source: index % 3 === 0 ? 'hosted' : 'embed',
      state,
      values: state === 'added' ? null : { EMAIL: person.email, FNAME: person.name.split(' ')[0] ?? '' },
      ...extra,
    }))
  }
  let index = 0
  for (let n = 0; n < form.counts.pending; n += 1) push(index++, 'pending', 40 + n * 95, n === 0 ? { confirmationSentAt: null } : {})
  for (let n = 0; n < form.counts.confirmed; n += 1) push(index++, 'confirmed', 180 + n * 140)
  for (let n = 0; n < form.counts.blocked; n += 1) push(index++, 'blocked', 400 + n * 60)
  for (let n = 0; n < form.counts.added; n += 1) push(index++, 'added', 700 + n * 310)
  if (form.counts.added > 5) {
    // One who never pressed the link, among the old rows.
    push(index++, 'expired', 60 * 24 * 40, { confirmedAt: null, record: null })
  }
  return rows
}

export type SignupState = {
  forms: NewsletterSignupForm[]
  properties: NewsletterSignupProperty[]
  /** Each form's people once read, so a write on one screen is the next screen's read. */
  signups: Map<string, NewsletterSignup[]>
}

export const createSignupState = (scenario: ReadonlySet<Scenario>): SignupState => ({
  forms: scenario.has('empty') ? [] : forms(),
  properties: PROPERTIES,
  signups: new Map(),
})

export const TEAM_NAME = TEAM.name
