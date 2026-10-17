import type test from 'node:test'

import {
  CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC,
  CONTACT_FORM_PUBLIC_PATHS,
  CONTACT_FORM_ROUTES,
  CONTACT_FORM_SUBMITTED_TOPIC,
  ContactFormSchema,
  NewsletterSubscribeResultSchema,
  type ContactForm,
  type ContactFormField,
} from '@nessie/schemas'
import { issueContactFormMarketingToken } from '@nessie/team-admin'

import { registerCommsContactRoutes } from '../src/routes/comms/contacts.js'
import { AUTH_SECRET, SITE, signupWorld, type SignupRules } from './newsletter-signup-fixture.js'

/**
 * The contact form suites' world (docs/standards/contact-forms.md): the
 * signup forms' world — team A with a manager and a responder, team B with an
 * outsider, the stub CRM, the API's CORS and the real limiter — with a
 * contact form made through its own routes and posted to as a site would.
 */

/** A form's fields as the setup screen writes them: one of every kind. */
export const EVERY_KIND: ContactFormField[] = [
  { help: '', kind: 'email', label: 'Email', options: [], propertyKey: 'emails', required: true, tag: 'EMAIL' },
  { help: '', kind: 'text', label: 'First name', options: [], propertyKey: 'name', required: true, tag: 'FNAME' },
  { help: '', kind: 'text', label: 'Last name', options: [], propertyKey: 'name', required: false, tag: 'LNAME' },
  { help: '', kind: 'phone', label: 'Phone', options: [], propertyKey: 'phone', required: false, tag: 'PHONE' },
  { help: '', kind: 'textarea', label: 'Message', options: [], propertyKey: null, required: true, tag: 'MESSAGE' },
  {
    help: '', kind: 'select', label: 'Topic', options: [{ label: 'Coffee', value: 'opt-coffee' }, { label: 'Tea', value: 'opt-tea' }],
    propertyKey: 'topic', required: false, tag: 'TOPIC',
  },
  {
    help: '', kind: 'radio', label: 'Size', options: [{ label: 'Small', value: 's' }, { label: 'Large', value: 'l' }],
    propertyKey: null, required: true, tag: 'SIZE',
  },
  {
    help: '', kind: 'checkboxes', label: 'Days', options: [{ label: 'Monday', value: 'mon' }, { label: 'Friday', value: 'fri' }],
    propertyKey: null, required: false, tag: 'DAYS',
  },
  { help: '', kind: 'checkbox', label: 'I am over 18', options: [], propertyKey: null, required: true, tag: 'ADULT' },
  { help: '', kind: 'consent', label: 'Send me news', options: [], propertyKey: null, required: false, tag: 'MARKETING' },
]

/** What a filled form posts, the marketing box left unticked. */
export const filled = (email: string): Record<string, string | string[]> => ({
  ADULT: 'yes', DAYS: ['fri', 'mon'], EMAIL: email, FNAME: 'Jana', LNAME: 'Nováková', MESSAGE: 'Do you roast decaf?',
  SIZE: 'l', TOPIC: 'opt-tea',
})

/** A body as a browser's form posts it: a field ticked more than once is posted once per value. */
export const urlencoded = (body: Record<string, string | readonly string[]>): string => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(body)) {
    for (const one of typeof value === 'string' ? [value] : value) params.append(key, one)
  }
  return params.toString()
}

export const result = (body: string) => NewsletterSubscribeResultSchema.parse(JSON.parse(body))

export const contactWorld = async (t: test.TestContext, input: { rules?: SignupRules } = {}) => {
  const world = await signupWorld(t, input)
  const { app, prisma, send } = world
  // The lists a form fills are read as Clients reads them, consent flag and all.
  registerCommsContactRoutes(app, world.deps, { resolveProvider: async () => world.provider })

  const contact = {
    /** A form through the routes — its own consent-required list unless one is named — then the settings given. */
    form: async (
      patch: Record<string, unknown> = {},
      create: { language?: string; listId?: string | null; name?: string } = {},
    ): Promise<ContactForm> => {
      const created = await send('POST', CONTACT_FORM_ROUTES.forms, {
        language: create.language ?? 'en-GB', listId: create.listId ?? null, name: create.name ?? 'Contact us',
      })
      if (created.statusCode !== 201) throw new Error(`contact form not created: ${created.body}`)
      const form = ContactFormSchema.parse(created.json().data)
      if (Object.keys(patch).length === 0) return form
      const patched = await send('PATCH', CONTACT_FORM_ROUTES.form(form.id), patch)
      if (patched.statusCode !== 200) throw new Error(`contact form not set up: ${patched.body}`)
      return ContactFormSchema.parse(patched.json().data)
    },
    /** A form with every kind of field and a notify mailbox. */
    open: async (extra: Record<string, unknown> = {}): Promise<ContactForm> => {
      const mailbox = await world.mailbox('Hello')
      return contact.form({ fields: EVERY_KIND, notifyConnectionId: mailbox.id, ...extra })
    },
    post: (form: Pick<ContactForm, 'id'>, body: Record<string, string | readonly string[]>, options: {
      headers?: Record<string, string>; ip?: string; kind?: 'form' | 'json' | 'plain'
    } = {}) => app.inject({
      method: 'POST',
      url: options.kind === 'plain' ? CONTACT_FORM_PUBLIC_PATHS.post(form.id) : CONTACT_FORM_PUBLIC_PATHS.postJson(form.id),
      remoteAddress: options.ip ?? world.place(),
      ...(options.kind === 'json'
        ? { headers: { origin: SITE, ...options.headers }, payload: body as Record<string, unknown> }
        : {
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, ...options.headers },
          payload: urlencoded(body),
        }),
    }),
    submissions: (formId: string) =>
      prisma.contactFormSubmission.findMany({ where: { formId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    submitted: (submissionId: string) => world.jobs(CONTACT_FORM_SUBMITTED_TOPIC, { submissionId }),
    marketingJobs: (submissionId: string) => world.jobs(CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC, { submissionId }),
    token: (submissionId: string) => issueContactFormMarketingToken(submissionId, AUTH_SECRET),
  }
  return { ...world, contact }
}

export type ContactWorld = Awaited<ReturnType<typeof contactWorld>>
