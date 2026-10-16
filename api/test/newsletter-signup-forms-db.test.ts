import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_SIGNUP_LIMITS,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSignupFormSchema,
  NewsletterSignupFormsResponseSchema,
  NewsletterSignupPropertiesResponseSchema,
} from '@nessie/schemas'

import { FIELDS, ROOT, signupWorld } from './newsletter-signup-fixture.js'

/**
 * A team's signup forms through the signed-in routes
 * (docs/standards/newsletter.md → "Signup forms") against real Postgres and a
 * stub CRM: the fixed words a new form starts with, the fields held to the
 * CRM's properties as the person reads them, the mailbox and list a form may
 * name, the cap, and the team as the boundary.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a new form starts in its language, with the email field on the CRM’s email identity', async (t) => {
  const f = await signupWorld(t)
  const list = await f.list()
  const created = await f.send('POST', `${ROOT}/forms`, { language: 'cs', listId: list.id, name: 'Patička webu' })
  assert.equal(created.statusCode, 201)
  const form = NewsletterSignupFormSchema.parse(created.json().data)
  const words = NEWSLETTER_SIGNUP_WORDS.cs
  assert.equal(form.title, words.title)
  assert.equal(form.buttonLabel, words.button)
  assert.equal(form.language, 'cs')
  assert.deepEqual(form.fields, [{
    help: '', kind: 'email', label: words.emailLabel, options: [], propertyKey: 'emails', required: true, tag: 'EMAIL',
  }])
  assert.equal(form.style, 'classic')
  assert.deepEqual(form.counts, { added: 0, blocked: 0, confirmed: 0, pending: 0 })
  // No campaign has named a mailbox yet, so nothing can send its confirmation email.
  assert.equal(form.sender, null)
  assert.equal(form.blocked, 'noSender')
  const audit = await f.prisma.auditLog.findMany({ where: { action: 'comms.newsletter.form_created', resourceId: form.id } })
  assert.equal(audit.length, 1)
  assert.equal(JSON.stringify(audit[0]?.metadata).includes('Patička'), false, 'the audit names no words of the team')
})

dbTest('a new form sends from the mailbox the team’s last campaign used, when the person may', async (t) => {
  const f = await signupWorld(t)
  const sender = await f.mailbox()
  await f.prisma.newsletterCampaign.create({ data: {
    content: { content: [], root: { props: {} } }, createdByUserId: f.seed.manager.id, name: 'October',
    organizationId: f.seed.organizationId, senderConnectionId: sender.id, teamId: f.seed.teamA,
  } })
  const form = await f.form()
  assert.equal(form.sender?.connectionId, sender.id)
  assert.equal(form.blocked, null)

  // Somebody who may not send from it gets a form with no mailbox, and chooses one.
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { status: 'disabled' } })
  const later = await f.form()
  assert.equal(later.sender, null)
  assert.equal(later.blocked, 'noSender')
})

dbTest('the properties a form may ask for are the CRM’s writable ones a stranger can type', async (t) => {
  const f = await signupWorld(t)
  const response = await f.get(`${ROOT}/forms/properties`)
  assert.equal(response.statusCode, 200)
  const { properties } = NewsletterSignupPropertiesResponseSchema.parse(response.json().data)
  assert.deepEqual(properties.map((row) => row.key), ['emails', 'name', 'phone', 'company', 'work_email', 'topic'])
  assert.deepEqual(properties.find((row) => row.key === 'topic')?.options,
    [{ label: 'Coffee', value: 'opt-coffee' }, { label: 'Tea', value: 'opt-tea' }])
  assert.equal(properties.find((row) => row.key === 'emails')?.identity, 'email')
  assert.equal(properties.find((row) => row.key === 'name')?.isName, true)

  f.world.crmDown = true
  const down = await f.get(`${ROOT}/forms/properties`)
  assert.equal(down.statusCode, 503)
  assert.equal(down.json().error.code, 'CRM_UNAVAILABLE')
})

dbTest('fields are held to the CRM: each tag at fault is named', async (t) => {
  const f = await signupWorld(t)
  const form = await f.form()
  const saved = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { fields: FIELDS })
  assert.equal(saved.statusCode, 200)
  // A given and a family name share the one name property.
  assert.deepEqual(NewsletterSignupFormSchema.parse(saved.json().data).fields, FIELDS)

  const refused = async (fields: unknown[], tags: string[]) => {
    const response = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { fields })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error.code, 'NEWSLETTER_FORM_FIELD_INVALID')
    assert.deepEqual(response.json().error.details, { tags })
  }
  const [email] = FIELDS
  const field = (tag: string, propertyKey: string, kind = 'text', options: unknown[] = []) =>
    ({ help: '', kind, label: tag, options, propertyKey, required: false, tag })
  await refused([email, field('NICK', 'nickname')], ['NICK'])
  await refused([email, field('SCORE', 'score')], ['SCORE'])
  await refused([email, field('AUTO', 'computed')], ['AUTO'])
  await refused([email, field('CO', 'company'), field('CO2', 'company')], ['CO', 'CO2'])
  await refused([email, field('PHONE', 'phone')], ['PHONE'])
  await refused([email, field('TOPIC', 'topic', 'choice', [{ label: 'Juice', value: 'opt-juice' }])], ['TOPIC'])
  // The email field is the identity duplicates are found by, never another address.
  await refused([{ ...email, propertyKey: 'work_email' }], ['EMAIL'])
  // The contract's own rule comes first: one required EMAIL field.
  const noEmail = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { fields: [field('CO', 'company')] })
  assert.equal(noEmail.statusCode, 400)
  assert.equal(noEmail.json().error.code, 'VALIDATION_ERROR')
})

dbTest('a form names only the team’s lists and the mailboxes the person may send from', async (t) => {
  const f = await signupWorld(t)
  const form = await f.form()
  const otherTeams = await f.list('Sales list', f.seed.teamB)
  const list = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { listId: otherTeams.id })
  assert.equal(list.statusCode, 404)
  assert.equal(list.json().error.code, 'NEWSLETTER_LIST_NOT_FOUND')

  const foreign = await f.mailbox('Sales', f.seed.teamB)
  const sender = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { senderConnectionId: foreign.id })
  assert.equal(sender.statusCode, 409)
  assert.equal(sender.json().error.code, 'NEWSLETTER_SENDER_UNAVAILABLE')

  const own = await f.mailbox()
  const ready = NewsletterSignupFormSchema.parse((await f.send('PATCH', `${ROOT}/forms/${form.id}`, {
    redirectUrl: 'https://www.acme-coffee.test/thanks', senderConnectionId: own.id, style: 'horizontal',
    successMessage: 'Check your inbox, friend.',
  })).json().data)
  assert.equal(ready.blocked, null)
  assert.equal(ready.redirectUrl, 'https://www.acme-coffee.test/thanks')

  // The list going takes the form's list with it: the form then takes nobody.
  await f.prisma.commsContactList.delete({ where: { id: form.listId! } })
  const orphan = NewsletterSignupFormSchema.parse((await f.get(`${ROOT}/forms/${form.id}`)).json().data)
  assert.equal(orphan.listId, null)
  assert.equal(orphan.blocked, 'noList')
  const audit = await f.prisma.auditLog.findMany({ where: { action: 'comms.newsletter.form_updated', resourceId: form.id } })
  assert.deepEqual(audit.map((row) => (row.metadata as { fields: string[] }).fields),
    [['redirectUrl', 'senderConnectionId', 'style', 'successMessage']])
})

dbTest('another team’s form is nobody’s: missing to read, change or delete', async (t) => {
  const f = await signupWorld(t)
  const form = await f.form()
  f.as(f.seed.outsider.id)
  const listed = NewsletterSignupFormsResponseSchema.parse((await f.get(`${ROOT}/forms`)).json().data)
  assert.deepEqual(listed.forms, [])
  for (const response of [
    await f.get(`${ROOT}/forms/${form.id}`),
    await f.send('PATCH', `${ROOT}/forms/${form.id}`, { name: 'Mine now' }),
    await f.send('DELETE', `${ROOT}/forms/${form.id}`, { delete: true }),
    await f.get(`${ROOT}/forms/${form.id}/signups`),
  ]) {
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'NEWSLETTER_FORM_NOT_FOUND')
  }
  f.as(f.seed.responder.id)
  const own = NewsletterSignupFormsResponseSchema.parse((await f.get(`${ROOT}/forms`)).json().data)
  assert.deepEqual(own.forms.map((row) => row.id), [form.id])
})

dbTest('a team keeps fifty forms; a delete is a person’s, from a permitted origin', async (t) => {
  const f = await signupWorld(t)
  const list = await f.list()
  const kept = NEWSLETTER_SIGNUP_LIMITS.formsPerTeam - 1
  await f.prisma.newsletterSignupForm.createMany({ data: Array.from({ length: kept },
    (_, index) => ({
      fields: [], listId: list.id, name: `Form ${index}`, organizationId: f.seed.organizationId, teamId: f.seed.teamA,
    })) })
  const last = await f.form({}, { listId: list.id })
  const over = await f.send('POST', `${ROOT}/forms`, { language: 'en-GB', listId: list.id, name: 'One more' })
  assert.equal(over.statusCode, 409)
  assert.equal(over.json().error.code, 'NEWSLETTER_FORM_LIMIT')

  const bare = await f.app.inject({ method: 'DELETE', url: `${ROOT}/forms/${last.id}`, payload: { delete: true } })
  assert.equal(bare.statusCode, 403)
  const deleted = await f.send('DELETE', `${ROOT}/forms/${last.id}`, { delete: true })
  assert.equal(deleted.statusCode, 204)
  assert.equal(await f.prisma.newsletterSignupForm.count({ where: { id: last.id } }), 0)
  const audit = await f.prisma.auditLog.count({ where: { action: 'comms.newsletter.form_deleted', resourceId: last.id } })
  assert.equal(audit, 1)
})
