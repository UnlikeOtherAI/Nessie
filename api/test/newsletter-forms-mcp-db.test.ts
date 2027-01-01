import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTACT_FORM_PUBLIC_PATHS,
  CONTACT_FORM_ROUTES,
  ContactFormSchema,
  ContactFormSubmissionPageSchema,
  NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  NewsletterSignupFormSchema,
  NewsletterSignupPageSchema,
  PUBLIC_FORM_LOCATION_UNKNOWN,
} from '@nessie/schemas'
import type { AgentAccessScope } from '@prisma/client'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { address, FIELDS, ROOT, signupWorld } from './newsletter-signup-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const signup = 'nessie_newsletter_signup_'
const contact = 'nessie_contactform_'
const create = { language: 'en-GB', listId: null, name: 'MCP test form' }

const serveForms = async (t: test.TestContext) => {
  const world = await signupWorld(t)
  const { app, deps, prisma, seed } = world
  const clients = createMcpClientsRuntime(deps, { meta: null, sms: null, stages: commsStagesReaderFor(deps) })
  clients.contacts.resolveProvider = async () => world.provider
  await app.register(async (mcp) => {
    registerGlobalAuthHook(mcp, { ...deps, authenticateRequest: async () => false })
    registerMcpEndpointRoutes(mcp, deps, undefined, clients)
  })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: seed.teamA } })
  await prisma.projectMember.createMany({
    data: [seed.manager, seed.outsider].map(({ id }) => ({ projectId, role: 'member', userId: id })),
  })
  const tokenFor = async (scopes: AgentAccessScope[], outside = false) => (await mintAgentAccessCredential(prisma, {
    label: 'Forms MCP test',
    organizationId: seed.organizationId,
    projectId,
    scopes,
    teamId: outside ? seed.teamB : seed.teamA,
    userId: outside ? seed.outsider.id : seed.manager.id,
  })).token
  const full = await tokenFor(['clients_read', 'clients_write', 'clients_send'])
  const empty = await tokenFor(['boards_read'])
  const writer = await tokenFor(['clients_read', 'clients_write'])
  const other = await tokenFor(['clients_read', 'clients_write', 'clients_send'], true)
  const call = async (name: string, args: Record<string, unknown> = {}, token = full) => {
    const response = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'mcp-protocol-version': '2025-06-18',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      signal: AbortSignal.timeout(20_000),
    })
    const body = await response.text()
    assert.equal(response.status, 200, body)
    const event = body.split('\n').find(line => line.startsWith('data: '))
    assert.ok(event, body)
    const wire = JSON.parse(event.slice(6))
    assert.ok(wire.result, body)
    const result = wire.result
    return { isError: Boolean(result.isError), payload: JSON.parse(result.content[0].text) }
  }
  const allowed = async (scope: AgentAccessScope, name: string, args: Record<string, unknown> = {}) => {
    const denied = await call(name, args, scope === 'clients_send' ? writer : empty)
    assert.equal(denied.isError, true, name)
    assert.equal(denied.payload.scope, scope, name)
    const result = await call(name, args)
    assert.equal(result.isError, false, `${name}: ${JSON.stringify(result.payload)}`)
    return result.payload
  }
  const submit = (path: string, pageUrl: string, fields: Record<string, string>) => fetch(new URL(path, origin), {
    body: new URLSearchParams(fields),
    headers: { origin: new URL(pageUrl).origin, referer: pageUrl },
    method: 'POST',
    redirect: 'manual',
  })
  return { ...world, allowed, call, other, submit }
}

databaseTest('paired MCP manages newsletter signup forms and queues a pending confirmation again', async (t) => {
  const f = await serveForms(t)
  const form = NewsletterSignupFormSchema.parse(await f.allowed('clients_write', signup + 'form_write', { action: 'create', ...create }))
  const args = { formId: form.id }
  const forms = await f.allowed('clients_read', signup + 'form_get')
  assert.deepEqual(forms.forms.map((row: { id: string }) => row.id), [form.id])
  assert.deepEqual((await f.call(signup + 'form_get', {}, f.other)).payload.forms, [])
  assert.equal((await f.call(signup + 'form_get', args, f.other)).payload.code, 'NEWSLETTER_FORM_NOT_FOUND')
  const properties = await f.allowed('clients_read', signup + 'form_get', { includeProperties: true })
  assert.ok(properties.properties.some((row: { key: string }) => row.key === 'name'))
  const foreignSender = await f.mailbox('Sales', f.seed.teamB)
  const wrongMailbox = await f.call(signup + 'form_write', { action: 'update',
    ...args, changes: { senderConnectionId: foreignSender.id },
  })
  assert.equal(wrongMailbox.payload.code, 'NEWSLETTER_SENDER_UNAVAILABLE')
  const missingKeys = await f.call(signup + 'form_write', { action: 'update', ...args, changes: { challenge: true } })
  assert.equal(missingKeys.payload.code, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED')
  assert.match(missingKeys.payload.challengeSetupUrl, /\/comms\/newsletter\?tab=settings$/)
  const sender = await f.mailbox()
  await f.allowed('clients_write', signup + 'form_write', { action: 'update',
    ...args, changes: { fields: FIELDS, senderConnectionId: sender.id },
  })
  const located = await f.allowed('clients_write', signup + 'form_write', { action: 'update', ...args, changes: { recordLocation: true } })
  assert.equal(located.recordLocation, true)
  const read = await f.allowed('clients_read', signup + 'form_get', args)
  assert.equal(read.recordLocation, true)
  assert.ok(read.pageUrl.endsWith(NEWSLETTER_SIGNUP_PUBLIC_PATHS.page(form.id)))
  assert.match(read.embedCode, /First name/)
  assert.match(read.embedCode, /newsletter\/subscribe\/post/)
  // The brief the Embed tab hands a coding assistant, with every field's tag.
  assert.match(read.assistantBrief, /^# Add the "/)
  for (const field of FIELDS) assert.ok(read.assistantBrief.includes(`\`${field.tag}\``), field.tag)
  assert.equal((await f.get(`${ROOT}/forms/${form.id}`)).json().data.fields.length, FIELDS.length)

  const email = address()
  const submitted = await f.submit(NEWSLETTER_SIGNUP_PUBLIC_PATHS.post(form.id), read.pageUrl, { EMAIL: email, FNAME: 'Jana' })
  assert.equal(submitted.status, 303)
  const listed = NewsletterSignupPageSchema.parse(await f.allowed('clients_read', signup + 'list', args))
  assert.equal(listed.rows[0]?.email, email)
  assert.equal(listed.rows[0]?.state, 'pending')
  // This world has no city database: recorded, and unknown.
  assert.deepEqual(listed.rows[0]?.location, PUBLIC_FORM_LOCATION_UNKNOWN)
  const signupId = listed.rows[0]!.id
  const row = { ...args, signupId }
  assert.equal((await f.call(signup + 'act', { ...row, action: 'resend' }, f.other)).payload.code, 'NEWSLETTER_FORM_NOT_FOUND')
  try {
    const resend = await f.allowed('clients_send', signup + 'act', { ...row, action: 'resend' })
    assert.equal(resend.id, signupId)
    assert.equal((await f.jobs(NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC, { signupId })).length, 2)
    assert.deepEqual(await f.allowed('clients_write', signup + 'act', { ...row, action: 'delete' }), { deleted: true })
    assert.deepEqual((await f.get(`${ROOT}/forms/${form.id}/signups`)).json().data.rows, [])
    assert.deepEqual(await f.allowed('clients_write', signup + 'form_write', { ...args, action: 'delete' }), { deleted: true })
    assert.equal((await f.get(`${ROOT}/forms/${form.id}`)).statusCode, 404)
  } finally {
    await f.prisma.queueJob.deleteMany({
      where: { topic: NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC, payload: { path: ['signupId'], equals: signupId } },
    })
  }
})

databaseTest('paired MCP manages contact forms while keeping consent and challenge rules', async (t) => {
  const f = await serveForms(t)
  const list = await f.list()
  const unconsented = await f.call(contact + 'write', { action: 'create', ...create, listId: list.id })
  assert.equal(unconsented.payload.code, 'CONTACT_FORM_LIST_NOT_CONSENTED')
  const form = ContactFormSchema.parse(await f.allowed('clients_write', contact + 'write', { action: 'create', ...create }))
  const args = { formId: form.id }
  assert.equal((await f.call(contact + 'get', args, f.other)).payload.code, 'CONTACT_FORM_NOT_FOUND')
  const consent = form.fields.find(field => field.kind === 'consent')
  assert.ok(consent)
  const fields = form.fields.map(field => field.kind === 'consent' ? { ...field, label: 'Send me updates' } : field)
  await f.allowed('clients_write', contact + 'write', { action: 'update', ...args, changes: { fields, recordLocation: true, title: 'Write to us' } })
  const blocked = await f.call(contact + 'write', { action: 'update', ...args, changes: { listId: list.id } })
  assert.equal(blocked.payload.code, 'CONTACT_FORM_LIST_NOT_CONSENTED')
  const challenge = await f.call(contact + 'write', { action: 'update', ...args, changes: { challenge: true } })
  assert.equal(challenge.payload.code, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED')
  assert.match(challenge.payload.challengeSetupUrl, /\/comms\/newsletter\?tab=settings$/)

  const read = await f.allowed('clients_read', contact + 'get', args)
  assert.ok(read.pageUrl.endsWith(CONTACT_FORM_PUBLIC_PATHS.page(form.id)))
  assert.match(read.embedCode, /Send me updates/)
  assert.match(read.embedCode, /contact\/post/)
  assert.equal((await f.get(CONTACT_FORM_ROUTES.form(form.id))).json().data.title, 'Write to us')
  assert.equal((await f.prisma.commsContactList.findUniqueOrThrow({ where: { id: form.listId! } })).consentRequired, true)

  const email = address()
  const submitted = await f.submit(CONTACT_FORM_PUBLIC_PATHS.post(form.id), read.pageUrl, {
    EMAIL: email, MESSAGE: 'Hello', [consent.tag]: 'yes',
  })
  assert.equal(submitted.status, 303)
  const response = await f.get(CONTACT_FORM_ROUTES.submissions(form.id))
  assert.equal(response.statusCode, 200, response.body)
  const [submission] = ContactFormSubmissionPageSchema.parse(response.json().data).submissions
  assert.ok(submission)
  assert.equal(submission.email, email)
  assert.equal(submission.marketing, 'pending')
  const row = { ...args, submissionId: submission.id }
  const opened = await f.allowed('clients_read', contact + 'submission_get', row)
  assert.deepEqual(opened.location, PUBLIC_FORM_LOCATION_UNKNOWN)
  assert.equal((await f.call(contact + 'submission_act', { ...row, action: 'delete' }, f.other)).payload.code, 'CONTACT_FORM_NOT_FOUND')
  assert.deepEqual(await f.allowed('clients_write', contact + 'submission_act', { ...row, action: 'delete' }), { deleted: true })
  assert.equal((await f.get(CONTACT_FORM_ROUTES.submission(form.id, row.submissionId))).statusCode, 404)
  assert.deepEqual(await f.allowed('clients_write', contact + 'write', { ...args, action: 'delete' }), { deleted: true })
  assert.equal((await f.get(CONTACT_FORM_ROUTES.form(form.id))).statusCode, 404)
})
