import {
  CommsContactListDeleteInputSchema,
  CommsContactListInputSchema,
  NEWSLETTER_SIGNUP_LIMITS,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSignupFormCreateSchema,
  NewsletterSignupFormUpdateSchema,
  NewsletterSignupQuerySchema,
  type NewsletterSignup,
  type NewsletterSignupForm,
  type NewsletterSignupFormPublic,
} from '@nessie/schemas'

import { NOW_ISO, SENDERS } from './mock-data'
import { Refusal, created, deleted, parse, route, type MockRoute } from './mock-http'
import { signupsFor, type SignupState } from './mock-signup-state'
import { nextId, type MockState } from './mock-state'

const ROOT = '/api/v1/comms/newsletter/forms'
const one = (tail = '') => new RegExp(`^${ROOT}/([^/]+)${tail}$`)

/**
 * Every signup form route of the contract
 * (docs/plans/2026-10-16-newsletter-signup-forms.md → Tranche A), over the
 * fixture's own rows. Each write is read with the contract's schema and
 * refused with the contract's code, as the API would.
 */
export const signupRoutes = (signup: SignupState, state: MockState): MockRoute[] => {
  const find = (id: string | undefined): NewsletterSignupForm => {
    const form = signup.forms.find((row) => row.id === id)
    if (!form) throw new Refusal(404, 'NEWSLETTER_FORM_NOT_FOUND')
    return form
  }
  const put = (form: NewsletterSignupForm): NewsletterSignupForm => {
    const next = { ...form, blocked: !form.listId ? 'noList' as const : !form.sender ? 'noSender' as const : null }
    signup.forms = signup.forms.map((row) => (row.id === next.id ? next : row))
    return next
  }
  const rowsOf = (form: NewsletterSignupForm): NewsletterSignup[] => {
    const held = signup.signups.get(form.id)
    if (held) return held
    const rows = signupsFor(form)
    signup.signups.set(form.id, rows)
    return rows
  }
  const recount = (form: NewsletterSignupForm): NewsletterSignupForm => {
    const rows = rowsOf(form)
    const count = (state: NewsletterSignup['state']) => rows.filter((row) => row.state === state).length
    const counts = { added: count('added'), blocked: count('blocked'), confirmed: count('confirmed'), pending: count('pending') }
    return put({ ...form, counts })
  }
  const publicView = (form: NewsletterSignupForm): NewsletterSignupFormPublic => ({
    accepting: form.blocked === null,
    buttonLabel: form.buttonLabel,
    challenge: form.challenge && state.settings.challenge
      ? { provider: state.settings.challenge.provider, siteKey: state.settings.challenge.siteKey } : null,
    description: form.description,
    fields: form.fields.map(({ propertyKey: _propertyKey, ...field }) => field),
    id: form.id,
    language: form.language,
    style: form.style,
    successMessage: form.successMessage,
      brandName: form.title,
    title: form.title,
  })

  return [
    // A new form may name a new list in the same dialog; Contacts' own route answers it.
    route('POST', /^\/api\/v1\/comms\/contact-lists$/, ({ body }) => {
      const input = parse(CommsContactListInputSchema, body, 'List create')
      const list = { consentRequired: false, count: 0, createdAt: NOW_ISO, id: nextId(state, '5'), name: input.name }
      state.lists = [...state.lists, list]
      return created(list)
    }),
    route('GET', new RegExp(`^${ROOT}$`), () => ({ forms: signup.forms })),
    // The Channels page: one email account, beside which the installed forms stand as websites.
    route('GET', /^\/api\/v1\/comms\/endpoints$/, () => ({
      availableMailboxes: [],
      endpoints: [{
        activatedAt: '2026-03-01T09:00:00.000Z', address: 'hello@acmecoffee.cz', canDisconnect: false, canManage: true,
        canManageAgents: true, canRead: true, canReply: true, canSync: true, connection: null, health: 'healthy',
        historyComplete: true, historyTruncated: false, id: '90000000-0000-4000-8000-000000000001', label: 'Acme Coffee',
        lastSyncAttemptAt: NOW_ISO, lastSyncedAt: NOW_ISO, mailboxConnectionId: '90000000-0000-4000-8000-000000000002',
        provider: 'email', repliesEnabled: true, status: 'active', syncHealthCode: 'healthy',
        teamId: '90000000-0000-4000-8000-000000000003',
      }],
    })),
    route('POST', new RegExp(`^${ROOT}$`), ({ body }) => {
      const input = parse(NewsletterSignupFormCreateSchema, body, 'Form create')
      if (input.listId !== null && !state.lists.some((list) => list.id === input.listId)) {
        throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
      }
      if (signup.forms.length >= NEWSLETTER_SIGNUP_LIMITS.formsPerTeam) throw new Refusal(409, 'NEWSLETTER_FORM_LIMIT')
      // No list chosen: the form gets one of its own, named after it, as the server does.
      let listId = input.listId
      if (listId === null) {
        const own = { consentRequired: false, count: 0, createdAt: NOW_ISO, id: nextId(state, '5'), name: input.name }
        state.lists = [...state.lists, own]
        listId = own.id
      }
      const words = NEWSLETTER_SIGNUP_WORDS[input.language]
      const form: NewsletterSignupForm = {
        blocked: null,
        buttonLabel: words.button,
        challenge: false,
        channel: false,
        counts: { added: 0, blocked: 0, confirmed: 0, pending: 0 },
        createdAt: NOW_ISO,
        description: '',
        fields: [{
          help: '', kind: 'email', label: words.emailLabel, options: [], propertyKey: 'email', required: true, tag: 'EMAIL',
        }],
        id: nextId(state, '8'),
        installation: null,
        language: input.language,
        listId,
        name: input.name,
        recordIpAddress: false,
        recordLocation: false,
        redirectUrl: null,
        sender: SENDERS[0] ?? null,
        style: 'classic',
        successMessage: '',
        title: words.title,
        updatedAt: NOW_ISO,
      }
      signup.forms = [form, ...signup.forms]
      return created(form)
    }),
    route('GET', new RegExp(`^${ROOT}/properties$`), () => ({ properties: signup.properties })),
    route('GET', one(), ({ params }) => find(params[0])),
    route('PATCH', one(), ({ body, params }) => {
      const form = find(params[0])
      const patch = parse(NewsletterSignupFormUpdateSchema, body, 'Form update')
      if (patch.listId !== undefined && !state.lists.some((list) => list.id === patch.listId)) {
        throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
      }
      if (patch.challenge && !state.settings.challenge) throw new Refusal(409, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED')
      if (patch.fields) {
        const bad = patch.fields.filter((field) =>
          !signup.properties.some((property) => property.key === field.propertyKey))
        if (bad.length > 0) throw new Refusal(400, 'NEWSLETTER_FORM_FIELD_INVALID', { tags: bad.map((field) => field.tag) })
      }
      const sender = patch.senderConnectionId === undefined ? form.sender
        : SENDERS.find((row) => row.connectionId === patch.senderConnectionId) ?? null
      if (patch.senderConnectionId && !sender) throw new Refusal(409, 'NEWSLETTER_SENDER_UNAVAILABLE')
      const rest = { ...patch }
      delete rest.senderConnectionId
      return put({ ...form, ...rest, sender, updatedAt: NOW_ISO })
    }),
    route('DELETE', one(), ({ body, params }) => {
      parse(CommsContactListDeleteInputSchema, body, 'Form delete')
      find(params[0])
      signup.forms = signup.forms.filter((row) => row.id !== params[0])
      return deleted()
    }),
    route('GET', one('/signups'), ({ params, query }) => {
      const form = find(params[0])
      const input = parse(NewsletterSignupQuerySchema, Object.fromEntries(query.entries()), 'Signups query')
      const needle = input.q?.toLocaleLowerCase() ?? ''
      const rows = rowsOf(form)
        .filter((row) => input.filter === 'all' || row.state === input.filter)
        .filter((row) => !needle || row.email.includes(needle) || row.name.toLocaleLowerCase().includes(needle))
      const start = input.cursor ? Number(input.cursor) : 0
      const page = rows.slice(start, start + input.limit)
      const next = start + input.limit < rows.length ? String(start + input.limit) : null
      return { meta: { hasMore: next !== null, nextCursor: next, prevCursor: null, total: rows.length }, rows: page }
    }),
    route('POST', one('/signups/([^/]+)/resend'), ({ params }) => {
      const form = find(params[0])
      const rows = rowsOf(form)
      const row = rows.find((entry) => entry.id === params[1])
      if (!row) throw new Refusal(404, 'NEWSLETTER_SIGNUP_NOT_FOUND')
      if (row.state !== 'pending') throw new Refusal(409, 'NEWSLETTER_SIGNUP_NOT_PENDING')
      signup.signups.set(form.id, rows.map((entry) =>
        (entry.id === row.id ? { ...entry, confirmationSentAt: NOW_ISO } : entry)))
      return { ok: true }
    }),
    route('DELETE', one('/signups/([^/]+)'), ({ body, params }) => {
      parse(CommsContactListDeleteInputSchema, body, 'Signup delete')
      const form = find(params[0])
      const rows = rowsOf(form)
      if (!rows.some((entry) => entry.id === params[1])) throw new Refusal(404, 'NEWSLETTER_SIGNUP_NOT_FOUND')
      signup.signups.set(form.id, rows.filter((entry) => entry.id !== params[1]))
      recount(form)
      return deleted()
    }),
    // The hosted page's one read: the form as the world sees it.
    route('GET', /^\/api\/newsletter\/forms\/([^/]+)\/public$/, ({ params }) => publicView(find(params[0]))),
  ]
}
