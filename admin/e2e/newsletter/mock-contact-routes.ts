import {
  CONTACT_FORM_LIMITS,
  CONTACT_FORM_WORDS,
  CommsContactListDeleteInputSchema,
  ContactFormCreateSchema,
  ContactFormSubmissionQuerySchema,
  ContactFormSubmissionReadSchema,
  ContactFormUpdateSchema,
  type ContactForm,
  type ContactFormPublic,
  type ContactFormSubmission,
} from '@nessie/schemas'

import { NOW_ISO, SENDERS } from './mock-data'
import { Refusal, created, deleted, parse, route, type MockRoute } from './mock-http'
import type { ContactState } from './mock-contact-state'
import { nextId, type MockState } from './mock-state'

const ROOT = '/api/v1/comms/contact-forms'
const one = (tail = '') => new RegExp(`^${ROOT}/([^/]+)${tail}$`)

/**
 * Every contact form route of the contract (`CONTACT_FORM_ROUTES` and the
 * public form read), over the fixture's own rows. Each write is read with the
 * contract's schema and refused with the contract's code, as the API would.
 */
export const contactRoutes = (contact: ContactState, state: MockState): MockRoute[] => {
  const find = (id: string | undefined): ContactForm => {
    const form = contact.forms.find((row) => row.id === id)
    if (!form) throw new Refusal(404, 'CONTACT_FORM_NOT_FOUND')
    return form
  }
  const put = (form: ContactForm): ContactForm => {
    const next = { ...form, blocked: form.listId ? null : 'noList' as const }
    contact.forms = contact.forms.map((row) => (row.id === next.id ? next : row))
    return next
  }
  const rowsOf = (form: ContactForm): ContactFormSubmission[] => contact.submissions.get(form.id) ?? []
  const recount = (form: ContactForm) => {
    const rows = rowsOf(form)
    put({ ...form, counts: { total: rows.length, unread: rows.filter((row) => row.readAt === null).length } })
  }
  const consented = (listId: string) => {
    const list = state.lists.find((row) => row.id === listId)
    if (!list) throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
    if (!list.consentRequired) throw new Refusal(409, 'CONTACT_FORM_LIST_NOT_CONSENTED')
  }
  const publicView = (form: ContactForm): ContactFormPublic => ({
    accepting: form.blocked === null,
    buttonLabel: form.buttonLabel,
    challenge: form.challenge && state.settings.challenge
      ? { provider: state.settings.challenge.provider, siteKey: state.settings.challenge.siteKey } : null,
    description: form.description,
    fields: form.fields.map(({ propertyKey: _property, ...field }) => field),
    id: form.id,
    language: form.language,
    style: form.style,
    successMessage: form.successMessage,
    brandName: form.title,
    title: form.title,
  })

  return [
    route('GET', new RegExp(`^${ROOT}$`), () => ({ forms: contact.forms })),
    route('POST', new RegExp(`^${ROOT}$`), ({ body }) => {
      const input = parse(ContactFormCreateSchema, body, 'Contact form create')
      if (contact.forms.length >= CONTACT_FORM_LIMITS.formsPerTeam) throw new Refusal(409, 'CONTACT_FORM_LIMIT')
      let listId = input.listId
      if (listId === null) {
        const own = { consentRequired: true, count: 0, createdAt: NOW_ISO, id: nextId(state, '5'), name: input.name }
        state.lists = [...state.lists, own]
        listId = own.id
      } else {
        consented(listId)
      }
      const words = CONTACT_FORM_WORDS[input.language]
      const form: ContactForm = {
        blocked: null,
        buttonLabel: words.button,
        challenge: false,
        channel: true,
        counts: { total: 0, unread: 0 },
        createdAt: NOW_ISO,
        description: '',
        fields: [
          { help: '', kind: 'email', label: words.defaults.email, options: [], propertyKey: 'email', required: true, tag: 'EMAIL' },
          { help: '', kind: 'text', label: words.defaults.firstName, options: [], propertyKey: 'name', required: false, tag: 'FNAME' },
          { help: '', kind: 'text', label: words.defaults.lastName, options: [], propertyKey: 'name', required: false, tag: 'LNAME' },
          { help: '', kind: 'phone', label: words.defaults.phone, options: [], propertyKey: 'phone', required: false, tag: 'PHONE' },
          { help: '', kind: 'textarea', label: words.defaults.message, options: [], propertyKey: null, required: true, tag: 'MESSAGE' },
          { help: '', kind: 'consent', label: words.defaults.consent, options: [], propertyKey: null, required: false, tag: 'MARKETING' },
        ],
        id: nextId(state, 'c'),
        installation: null,
        language: input.language,
        listId,
        name: input.name,
        notify: SENDERS[0] ?? null,
        recordIpAddress: false,
        recordLocation: false,
        redirectUrl: null,
        style: 'classic',
        successMessage: '',
        title: words.title,
        updatedAt: NOW_ISO,
      }
      contact.forms = [form, ...contact.forms]
      contact.submissions.set(form.id, [])
      return created(form)
    }),
    route('GET', one(), ({ params }) => find(params[0])),
    route('PATCH', one(), ({ body, params }) => {
      const form = find(params[0])
      const patch = parse(ContactFormUpdateSchema, body, 'Contact form update')
      if (patch.listId !== undefined) consented(patch.listId)
      if (patch.challenge && !state.settings.challenge) throw new Refusal(409, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED')
      const notify = patch.notifyConnectionId === undefined ? form.notify
        : SENDERS.find((row) => row.connectionId === patch.notifyConnectionId) ?? null
      const rest = { ...patch }
      delete rest.notifyConnectionId
      return put({ ...form, ...rest, notify, updatedAt: NOW_ISO })
    }),
    route('DELETE', one(), ({ body, params }) => {
      parse(CommsContactListDeleteInputSchema, body, 'Contact form delete')
      find(params[0])
      contact.forms = contact.forms.filter((row) => row.id !== params[0])
      return deleted()
    }),
    route('GET', one('/submissions'), ({ params, query }) => {
      const form = find(params[0])
      const input = parse(ContactFormSubmissionQuerySchema, Object.fromEntries(query.entries()), 'Submissions query')
      const needle = input.q?.toLocaleLowerCase() ?? ''
      const all = rowsOf(form)
      const rows = all
        .filter((row) => input.filter === 'all' || (input.filter === 'unread' ? row.readAt === null : row.marketing !== 'none'))
        .filter((row) => !needle || row.email.includes(needle) || row.name.toLocaleLowerCase().includes(needle))
      const start = input.cursor ? Number(input.cursor) : 0
      const page = rows.slice(start, start + input.limit)
      const next = start + input.limit < rows.length ? String(start + input.limit) : null
      return {
        meta: {
          counts: {
            all: all.length, marketing: all.filter((row) => row.marketing !== 'none').length,
            unread: all.filter((row) => row.readAt === null).length,
          },
          nextCursor: next,
          total: rows.length,
        },
        submissions: page,
      }
    }),
    route('PATCH', one('/submissions/([^/]+)'), ({ body, params }) => {
      parse(ContactFormSubmissionReadSchema, body, 'Submission read')
      const form = find(params[0])
      const rows = rowsOf(form)
      if (!rows.some((row) => row.id === params[1])) throw new Refusal(404, 'CONTACT_FORM_SUBMISSION_NOT_FOUND')
      contact.submissions.set(form.id, rows.map((row) =>
        (row.id === params[1] && row.readAt === null ? { ...row, readAt: NOW_ISO } : row)))
      recount(form)
      return { ok: true }
    }),
    route('DELETE', one('/submissions/([^/]+)'), ({ body, params }) => {
      parse(CommsContactListDeleteInputSchema, body, 'Submission delete')
      const form = find(params[0])
      const rows = rowsOf(form)
      if (!rows.some((row) => row.id === params[1])) throw new Refusal(404, 'CONTACT_FORM_SUBMISSION_NOT_FOUND')
      contact.submissions.set(form.id, rows.filter((row) => row.id !== params[1]))
      recount(form)
      return deleted()
    }),
    // The hosted page's one read: the form as the world sees it.
    route('GET', /^\/api\/contact\/forms\/([^/]+)\/public$/, ({ params }) => publicView(find(params[0]))),
  ]
}
