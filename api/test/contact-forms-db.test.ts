import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTACT_FORM_LIMITS,
  CONTACT_FORM_ROUTES,
  CONTACT_FORM_WORDS,
  CommsContactListsResponseSchema,
  ContactFormSchema,
  ContactFormsResponseSchema,
} from '@nessie/schemas'

import { contactWorld, EVERY_KIND } from './contact-form-fixture.js'

/**
 * A team's contact forms through the signed-in routes
 * (docs/standards/contact-forms.md → "A form") against real Postgres and a
 * stub CRM: the fields a new form starts with, its own consent-required list,
 * the lists and mailboxes a form may name, the fields held to the CRM, the
 * cap and the team as the boundary.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a new form starts in its language with its own consent-required list and the default fields', async (t) => {
  const f = await contactWorld(t)
  const created = await f.send('POST', CONTACT_FORM_ROUTES.forms, { language: 'cs', listId: null, name: 'Napište nám' })
  assert.equal(created.statusCode, 201, created.body)
  const form = ContactFormSchema.parse(created.json().data)
  const words = CONTACT_FORM_WORDS.cs
  assert.equal(form.title, words.title)
  assert.equal(form.buttonLabel, words.button)
  assert.equal(form.channel, true, 'people who write in expect an answer')
  assert.equal(form.blocked, null)
  assert.deepEqual(form.counts, { total: 0, unread: 0 })
  // The CRM's email identity, its name (a DeepCRM name takes both halves) and its phone.
  assert.deepEqual(form.fields.map(({ kind, propertyKey, required, tag }) => ({ kind, propertyKey, required, tag })), [
    { kind: 'email', propertyKey: 'emails', required: true, tag: 'EMAIL' },
    { kind: 'text', propertyKey: 'name', required: false, tag: 'FNAME' },
    { kind: 'text', propertyKey: 'name', required: false, tag: 'LNAME' },
    { kind: 'phone', propertyKey: 'phone', required: false, tag: 'PHONE' },
    { kind: 'textarea', propertyKey: null, required: true, tag: 'MESSAGE' },
    { kind: 'consent', propertyKey: null, required: false, tag: 'MARKETING' },
  ])
  assert.deepEqual(form.fields.map((field) => field.label), [
    words.defaults.email, words.defaults.firstName, words.defaults.lastName, words.defaults.phone,
    words.defaults.message, words.defaults.consent,
  ])

  const list = await f.prisma.commsContactList.findUniqueOrThrow({ where: { id: form.listId! } })
  assert.equal(list.name, 'Napište nám')
  assert.equal(list.consentRequired, true)
  const lists = CommsContactListsResponseSchema.parse((await f.get('/api/v1/comms/contact-lists')).json().data)
  assert.equal(lists.lists.find((row) => row.id === list.id)?.consentRequired, true)
  const audit = await f.prisma.auditLog.findMany({ where: { action: 'comms.contact_form.created', resourceId: form.id } })
  assert.equal(audit.length, 1)
  assert.equal(JSON.stringify(audit[0]?.metadata).includes('Napište'), false, 'the audit names no words of the team')
  assert.equal(await f.prisma.auditLog.count({
    where: { action: 'comms.contact_list.created', resourceId: list.id },
  }), 1)
})

dbTest('a form fills only a list that requires consent: its own or another contact form’s', async (t) => {
  const f = await contactWorld(t)
  const imported = await f.list('Imported customers')
  const refused = await f.send('POST', CONTACT_FORM_ROUTES.forms, { language: 'en-GB', listId: imported.id, name: 'Shop' })
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().error.code, 'CONTACT_FORM_LIST_NOT_CONSENTED')
  const lists = CommsContactListsResponseSchema.parse((await f.get('/api/v1/comms/contact-lists')).json().data)
  assert.equal(lists.lists.find((row) => row.id === imported.id)?.consentRequired, false)

  const first = await f.contact.form()
  const second = await f.contact.form({}, { listId: first.listId, name: 'Footer' })
  assert.equal(second.listId, first.listId)
  const moved = await f.send('PATCH', CONTACT_FORM_ROUTES.form(second.id), { listId: imported.id })
  assert.equal(moved.statusCode, 409)
  assert.equal(moved.json().error.code, 'CONTACT_FORM_LIST_NOT_CONSENTED')
  const foreign = await f.list('Sales list', f.seed.teamB)
  const elsewhere = await f.send('PATCH', CONTACT_FORM_ROUTES.form(second.id), { listId: foreign.id })
  assert.equal(elsewhere.statusCode, 404)
  assert.equal(elsewhere.json().error.code, 'NEWSLETTER_LIST_NOT_FOUND')

  // The list going leaves the form with nowhere to put people.
  await f.prisma.commsContactList.delete({ where: { id: first.listId! } })
  const orphan = ContactFormSchema.parse((await f.get(CONTACT_FORM_ROUTES.form(first.id))).json().data)
  assert.equal(orphan.listId, null)
  assert.equal(orphan.blocked, 'noList')
})

dbTest('fields are held to the CRM, and a tick box keeps its answer on the submission', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.form()
  const saved = await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { fields: EVERY_KIND })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.deepEqual(ContactFormSchema.parse(saved.json().data).fields, EVERY_KIND)

  const [email] = EVERY_KIND
  const field = (tag: string, kind: string, propertyKey: string | null, options: unknown[] = []) =>
    ({ help: '', kind, label: tag, options, propertyKey, required: false, tag })
  const refused = async (fields: unknown[], tags: string[]) => {
    const response = await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { fields })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error.code, 'CONTACT_FORM_FIELD_INVALID')
    assert.deepEqual(response.json().error.details, { tags })
  }
  await refused([email, field('NICK', 'text', 'nickname')], ['NICK'])
  await refused([email, field('AUTO', 'text', 'computed')], ['AUTO'])
  await refused([email, field('PHONE', 'text', 'phone')], ['PHONE'])
  await refused([email, field('AGREE', 'checkbox', 'company')], ['AGREE'])
  await refused([email, field('DAYS', 'checkboxes', 'topic', [{ label: 'Tea', value: 'opt-tea' }])], ['DAYS'])
  await refused([email, field('TOPIC', 'select', 'topic', [{ label: 'Juice', value: 'opt-juice' }])], ['TOPIC'])
  await refused([email, field('CO', 'text', 'company'), field('CO2', 'textarea', 'company')], ['CO', 'CO2'])
  await refused([{ ...email, propertyKey: 'work_email' }], ['EMAIL'])
  // The contract's own rules come first: one required EMAIL, one optional MARKETING box, options on choices only.
  for (const fields of [
    [field('CO', 'text', 'company')],
    [email, { ...field('MARKETING', 'consent', null), required: true }],
    [email, field('SIZE', 'radio', null)],
  ]) {
    const response = await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { fields })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error.code, 'VALIDATION_ERROR')
  }
})

dbTest('the notify mailbox is one the person may send from, and a form keeps working without one', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.form()
  assert.equal(form.notify, null, 'no campaign has named a mailbox yet')
  assert.equal(form.blocked, null, 'submissions are kept even when nobody is told')
  const foreign = await f.mailbox('Sales', f.seed.teamB)
  const refused = await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { notifyConnectionId: foreign.id })
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().error.code, 'NEWSLETTER_SENDER_UNAVAILABLE')
  const own = await f.mailbox('Hello')
  const ready = ContactFormSchema.parse((await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), {
    channel: false, notifyConnectionId: own.id, redirectUrl: 'https://www.acme-coffee.test/thanks',
  })).json().data)
  assert.equal(ready.notify?.connectionId, own.id)
  assert.equal(ready.channel, false)
  const challenge = await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { challenge: true })
  assert.equal(challenge.statusCode, 409)
  assert.equal(challenge.json().error.code, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED')
  const audit = await f.prisma.auditLog.findMany({ where: { action: 'comms.contact_form.updated', resourceId: form.id } })
  assert.deepEqual(audit.map((row) => (row.metadata as { fields: string[] }).fields),
    [['channel', 'notifyConnectionId', 'redirectUrl']])

  // A new form is told through whoever the team's last campaign was from.
  await f.prisma.newsletterCampaign.create({ data: {
    content: { content: [], root: { props: {} } }, createdByUserId: f.seed.manager.id, name: 'October',
    organizationId: f.seed.organizationId, senderConnectionId: own.id, teamId: f.seed.teamA,
  } })
  assert.equal((await f.contact.form({}, { name: 'Second' })).notify?.connectionId, own.id)
})

dbTest('another team’s form is nobody’s: missing to read, change, delete or page', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.form()
  f.as(f.seed.outsider.id)
  assert.deepEqual(ContactFormsResponseSchema.parse((await f.get(CONTACT_FORM_ROUTES.forms)).json().data).forms, [])
  for (const response of [
    await f.get(CONTACT_FORM_ROUTES.form(form.id)),
    await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { name: 'Mine now' }),
    await f.send('DELETE', CONTACT_FORM_ROUTES.form(form.id), { delete: true }),
    await f.get(CONTACT_FORM_ROUTES.submissions(form.id)),
  ]) {
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'CONTACT_FORM_NOT_FOUND')
  }
  f.as(f.seed.responder.id)
  const own = ContactFormsResponseSchema.parse((await f.get(CONTACT_FORM_ROUTES.forms)).json().data)
  assert.deepEqual(own.forms.map((row) => row.id), [form.id])
})

dbTest('a team keeps fifty forms; a delete is a person’s, from a permitted origin', async (t) => {
  const f = await contactWorld(t)
  const first = await f.contact.form()
  await f.prisma.contactForm.createMany({ data: Array.from({ length: CONTACT_FORM_LIMITS.formsPerTeam - 1 },
    (_, index) => ({
      fields: [], listId: first.listId, name: `Form ${index}`, organizationId: f.seed.organizationId,
      teamId: f.seed.teamA,
    })) })
  const over = await f.send('POST', CONTACT_FORM_ROUTES.forms, { language: 'en-GB', listId: first.listId, name: 'One more' })
  assert.equal(over.statusCode, 409)
  assert.equal(over.json().error.code, 'CONTACT_FORM_LIMIT')

  const bare = await f.app.inject({ method: 'DELETE', url: CONTACT_FORM_ROUTES.form(first.id), payload: { delete: true } })
  assert.equal(bare.statusCode, 403)
  const deleted = await f.send('DELETE', CONTACT_FORM_ROUTES.form(first.id), { delete: true })
  assert.equal(deleted.statusCode, 204)
  assert.equal(await f.prisma.contactForm.count({ where: { id: first.id } }), 0)
  assert.equal(await f.prisma.commsContactList.count({ where: { id: first.listId! } }), 1, 'the list stays')
  assert.equal(await f.prisma.auditLog.count({ where: { action: 'comms.contact_form.deleted', resourceId: first.id } }), 1)
})
