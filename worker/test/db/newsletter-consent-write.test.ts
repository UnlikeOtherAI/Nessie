import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import type { McpToolResult } from '@nessie/mcp-client'
import { QueueRetryAfterError } from '@nessie/runtime'
import {
  newsletterSignupHoneypotName,
  type NewsletterConsentWriteJob,
  type NewsletterSignupField,
} from '@nessie/schemas'

import { consentIdempotencyKey } from '../../src/control/newsletter/consent-crm.js'
import type { DeepCrmSubjectCallFor } from '../../src/control/newsletter/consent-deepcrm.js'
import { HUBSPOT_CONSENT_PROPERTIES } from '../../src/control/newsletter/consent-hubspot.js'
import { writeNewsletterConsent, type ConsentWriteDeps } from '../../src/control/newsletter/consent-write.js'
import { withNewsletter, type NewsletterFixture } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * A person's marketing consent written into their team's CRM on their own act
 * (docs/standards/newsletter-signup-forms.md): the job over the newsletter
 * fixture's team and list, with DeepCRM's subject call and HubSpot's API as
 * functions that keep what they were asked.
 */

const field = (overrides: Partial<NewsletterSignupField> & Pick<NewsletterSignupField, 'propertyKey' | 'tag'>) =>
  ({ help: '', kind: 'text', label: overrides.tag, options: [], required: false, ...overrides }) as NewsletterSignupField

const DEEPCRM_FIELDS: NewsletterSignupField[] = [
  field({ kind: 'email', propertyKey: 'emails', required: true, tag: 'EMAIL' }),
  field({ propertyKey: 'name', tag: 'FNAME' }),
  field({ propertyKey: 'name', tag: 'LNAME' }),
  field({ propertyKey: 'company', tag: 'COMPANY' }),
  field({ kind: 'choice', options: [{ label: 'Beans', value: 'beans' }], propertyKey: 'topic', tag: 'TOPIC' }),
]

const HUBSPOT_FIELDS: NewsletterSignupField[] = [
  field({ kind: 'email', propertyKey: 'email', required: true, tag: 'EMAIL' }),
  field({ propertyKey: 'firstname', tag: 'FNAME' }),
  field({ propertyKey: 'lastname', tag: 'LNAME' }),
]

type Seeded = { authorityId: string; formId: string; orgRef: string; teamRef: string }

const seedDeepCrm = async (
  fixture: NewsletterFixture,
  form: Partial<Prisma.NewsletterSignupFormUncheckedCreateInput> = {},
): Promise<Seeded> => {
  const orgRef = randomUUID()
  const teamRef = randomUUID()
  const authority = await fixture.prisma.commsCrmAuthority.create({ data: {
    connectionRef: 'deepcrm-catalog', displayNameAttribute: 'name', emailAttribute: 'emails',
    externalOrgId: orgRef, externalTeamId: teamRef, objectType: 'person',
    organizationId: fixture.organizationId, provider: 'deepcrm', teamId: fixture.teamId,
  } })
  const { id: formId } = await fixture.prisma.newsletterSignupForm.create({ data: {
    fields: DEEPCRM_FIELDS, listId: fixture.listId, name: 'Footer', organizationId: fixture.organizationId,
    senderConnectionId: fixture.mailboxId, teamId: fixture.teamId, title: 'Monthly roast notes', ...form,
  } })
  return { authorityId: authority.id, formId, orgRef, teamRef }
}

const signupOf = async (
  fixture: NewsletterFixture,
  formId: string,
  overrides: Partial<Prisma.NewsletterSignupUncheckedCreateInput> = {},
) => {
  const email = `jana-${randomUUID().slice(0, 8)}@example.com`
  return fixture.prisma.newsletterSignup.create({ data: {
    confirmationCount: 1, email, formId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    values: {
      COMPANY: ' Acme Coffee ', EMAIL: email, FNAME: 'Jana', LNAME: 'Nováková', TOPIC: 'beans',
      // A bot's honeypot and a tag the form has not got: neither is the CRM's.
      [newsletterSignupHoneypotName(formId)]: 'http://spam.example', NOTAFIELD: 'stray',
    },
    ...overrides,
  } })
}

const rowOf = (fixture: NewsletterFixture, id: string) =>
  fixture.prisma.newsletterSignup.findUniqueOrThrow({ where: { id } })

const completed = (structured: Record<string, unknown>): McpToolResult =>
  ({ content: [], isError: false, structuredContent: structured })
const refusedWith = (code: string): McpToolResult =>
  ({ content: [], isError: true, structuredContent: { code, message: 'No.' } })

/** DeepCRM as the worker reaches it: every call kept with the team it was made for. */
const deepCrm = (answer: (args: Record<string, unknown>) => McpToolResult | Promise<McpToolResult>) => {
  type Call = { args: Record<string, unknown>; team: { externalOrgId: string; externalTeamId: string }; tool: string }
  const calls: Call[] = []
  const callFor: DeepCrmSubjectCallFor = (team) => async (tool, args) => {
    calls.push({ args, team, tool })
    return answer(args)
  }
  return { callFor, calls }
}

const depsOf = (fixture: NewsletterFixture, callFor: DeepCrmSubjectCallFor, extra: Partial<ConsentWriteDeps> = {}) => ({
  deepCrmCall: callFor,
  prisma: fixture.prisma,
  resolveSecret: async () => null,
  ...extra,
})

const jobOf = (
  fixture: NewsletterFixture,
  overrides: Partial<NewsletterConsentWriteJob> & Pick<NewsletterConsentWriteJob, 'email' | 'source' | 'state'>,
): NewsletterConsentWriteJob => ({ at: new Date().toISOString(), teamId: fixture.teamId, ...overrides })

const retryOf = async (work: Promise<void>): Promise<QueueRetryAfterError> => {
  try {
    await work
  } catch (error) {
    if (error instanceof QueueRetryAfterError) return error
    throw error
  }
  throw new Error('The job was expected to ask the queue to try again.')
}

runDatabaseTest('a DeepCRM signup is written as not confirmed, then on its confirmation joins the list', async () => {
  await withNewsletter(async (fixture) => {
    const seeded = await seedDeepCrm(fixture)
    const signup = await signupOf(fixture, seeded.formId)
    const crm = deepCrm(() => completed({
      at: new Date().toISOString(), created: crm.calls.length === 1, previous_state: null,
      record_id: 'person-1', state: 'not_confirmed', suppressed: false,
    }))
    const signedUp = jobOf(fixture, {
      at: '2026-10-16T10:00:00.000Z', email: signup.email, formId: seeded.formId, signupId: signup.id,
      source: 'signup_form', state: 'not_confirmed',
    })

    await writeNewsletterConsent(depsOf(fixture, crm.callFor), signedUp, { attempt: 1 })
    // DeepCRM fills its scalar or multi email attribute from the attested address.
    const createData = { company: 'Acme Coffee', name: { full: 'Jana Nováková' }, topic: 'beans' }
    assert.deepEqual(crm.calls, [{
      args: {
        at: '2026-10-16T10:00:00.000Z',
        create: { data: createData },
        email: signup.email,
        idempotency_key: consentIdempotencyKey(signedUp),
        object_type: 'person',
        source: 'signup_form',
        state: 'not_confirmed',
      },
      team: { externalOrgId: seeded.orgRef, externalTeamId: seeded.teamRef },
      tool: 'crm_consent_set',
    }], 'one subject call for the team\'s UOA scope, with the record made from the form\'s own fields only')
    let row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.authorityId, row.providerRecordId], ['pending', seeded.authorityId, 'person-1'],
      'the row names the record and waits for the link')
    assert.ok(row.values, 'and keeps what was typed until the person is added')
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { signupId: signup.id },
    }), 0, 'pending consent is not a subscriber')

    // They press the link: the API confirms the row and queues the confirmation's write.
    await fixture.prisma.newsletterSignup.update({ where: { id: signup.id }, data: { confirmedAt: new Date(), state: 'confirmed' } })
    const confirmed = jobOf(fixture, {
      at: '2026-10-16T10:05:00.000Z', email: signup.email, formId: seeded.formId, signupId: signup.id,
      source: 'signup_form', state: 'confirmed',
    })
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), confirmed, { attempt: 1 })
    assert.deepEqual(crm.calls[1]?.args, {
      at: '2026-10-16T10:05:00.000Z', create: { data: createData }, email: signup.email,
      idempotency_key: consentIdempotencyKey(confirmed), object_type: 'person', source: 'signup_form', state: 'confirmed',
    })
    row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.authorityId, row.providerRecordId, row.values, row.blockedCode],
      ['added', seeded.authorityId, 'person-1', null, null], 'added, by reference, keeping nothing typed')
    assert.ok(row.addedAt)
    assert.equal(row.addedByUserId, null, 'the person\'s own act, not a colleague\'s')
    const members = await fixture.prisma.commsContactListMember.findMany({ where: { listId: fixture.listId } })
    assert.deepEqual(members.map((member) => [member.authorityId, member.providerRecordId, member.addedByUserId]),
      [[seeded.authorityId, 'person-1', null]])
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { signupId: signup.id },
    }), 1, 'a confirmed new list membership creates one subscriber event')

    // Late jobs find the row moved on and write nothing, in the CRM or on the row.
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), signedUp, { attempt: 1 })
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), confirmed, { attempt: 1 })
    assert.equal(crm.calls.length, 2)
    assert.equal((await rowOf(fixture, signup.id)).state, 'added')
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { signupId: signup.id },
    }), 1, 'replayed consent does not create another event')

    const alreadyListed = await signupOf(fixture, seeded.formId, {
      confirmedAt: new Date(), state: 'confirmed',
    })
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), jobOf(fixture, {
      email: alreadyListed.email, formId: seeded.formId, signupId: alreadyListed.id,
      source: 'signup_form', state: 'confirmed',
    }), { attempt: 1 })
    assert.equal((await rowOf(fixture, alreadyListed.id)).state, 'added')
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { signupId: alreadyListed.id },
    }), 0, 'an existing list membership does not count as a new subscriber')
  })
})

runDatabaseTest('an unsubscribe from everything, and a subscribe again, write consent and nothing else', async () => {
  await withNewsletter(async (fixture) => {
    const seeded = await seedDeepCrm(fixture)
    const crm = deepCrm(() => completed({
      at: '2026-10-16T11:00:00.000Z', created: false, previous_state: 'confirmed', record_id: 'person-9',
      state: 'declined', suppressed: true,
    }))
    const declined = jobOf(fixture, { at: '2026-10-16T11:00:00.000Z', email: 'petr@example.com', source: 'unsubscribe', state: 'declined' })
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), declined, { attempt: 1 })
    const resubscribed = jobOf(fixture, { at: '2026-10-16T12:00:00.000Z', email: 'petr@example.com', source: 'resubscribe', state: 'confirmed' })
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), resubscribed, { attempt: 1 })
    assert.deepEqual(crm.calls.map((call) => call.args), [
      {
        at: '2026-10-16T11:00:00.000Z', email: 'petr@example.com', idempotency_key: consentIdempotencyKey(declined),
        object_type: 'person', source: 'unsubscribe', state: 'declined',
      },
      {
        at: '2026-10-16T12:00:00.000Z', email: 'petr@example.com', idempotency_key: consentIdempotencyKey(resubscribed),
        object_type: 'person', source: 'resubscribe', state: 'confirmed',
      },
    ], 'no record is made for somebody leaving or coming back')
    assert.notEqual(consentIdempotencyKey(declined), consentIdempotencyKey(resubscribed))
    assert.equal(await fixture.prisma.commsContactListMember.count({ where: { authorityId: seeded.authorityId } }), 0)
  })
})

runDatabaseTest('each refusal the CRM gives blocks the signup under its own word', async () => {
  await withNewsletter(async (fixture) => {
    const seeded = await seedDeepCrm(fixture)
    const cases: Array<[McpToolResult, string]> = [
      [refusedWith('APPROVAL_REQUIRED'), 'approvalRequired'],
      [refusedWith('POLICY_DENIED'), 'denied'],
      [refusedWith('VALIDATION_FAILED'), 'invalid'],
      [refusedWith('DUPLICATE_FOUND'), 'duplicate'],
      [{ content: [], inputRequests: {}, isError: false, resultType: 'input_required' }, 'approvalRequired'],
      [completed({ created: false, record_id: null, state: 'confirmed' }), 'invalid'],
    ]
    for (const [answer, code] of cases) {
      const signup = await signupOf(fixture, seeded.formId, { confirmedAt: new Date(), state: 'confirmed' })
      const crm = deepCrm(() => answer)
      await writeNewsletterConsent(depsOf(fixture, crm.callFor), jobOf(fixture, {
        email: signup.email, signupId: signup.id, source: 'signup_form', state: 'confirmed',
      }), { attempt: 1 })
      const row = await rowOf(fixture, signup.id)
      assert.deepEqual([row.state, row.blockedCode, row.providerRecordId], ['blocked', code, null], code)
    }
    // A refusal of a signup's first write blocks it too; its confirmation then finds nothing to do.
    const early = await signupOf(fixture, seeded.formId)
    await writeNewsletterConsent(depsOf(fixture, deepCrm(() => refusedWith('POLICY_DENIED')).callFor), jobOf(fixture, {
      email: early.email, signupId: early.id, source: 'signup_form', state: 'not_confirmed',
    }), { attempt: 1 })
    assert.deepEqual([(await rowOf(fixture, early.id)).state, (await rowOf(fixture, early.id)).blockedCode],
      ['blocked', 'denied'])
    assert.equal(await fixture.prisma.commsContactListMember.count({ where: { listId: fixture.listId } }), 0)
  })
})

runDatabaseTest('a form whose list is gone writes the consent and blocks the signup as having no list', async () => {
  await withNewsletter(async (fixture) => {
    const seeded = await seedDeepCrm(fixture, { listId: null })
    const signup = await signupOf(fixture, seeded.formId, { confirmedAt: new Date(), state: 'confirmed' })
    const crm = deepCrm(() => completed({ created: true, record_id: 'person-2', state: 'confirmed' }))
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), jobOf(fixture, {
      email: signup.email, signupId: signup.id, source: 'signup_form', state: 'confirmed',
    }), { attempt: 1 })
    const row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.blockedCode, row.authorityId, row.providerRecordId],
      ['blocked', 'noList', seeded.authorityId, 'person-2'])
    assert.equal(crm.calls.length, 1, 'their consent is theirs whatever became of the list')
  })
})

runDatabaseTest('a CRM that does not answer is asked again, doubling, for a day; then the signup is unavailable', async () => {
  await withNewsletter(async (fixture) => {
    const seeded = await seedDeepCrm(fixture)
    const signup = await signupOf(fixture, seeded.formId, { confirmedAt: new Date(), state: 'confirmed' })
    const job = jobOf(fixture, { email: signup.email, signupId: signup.id, source: 'signup_form', state: 'confirmed' })
    const silent = deepCrm(() => { throw new Error('DeepCRM timed out') })

    const first = await retryOf(writeNewsletterConsent(depsOf(fixture, silent.callFor), job, { attempt: 1 }))
    assert.equal(first.delayMs, 60_000)
    const third = await retryOf(writeNewsletterConsent(depsOf(fixture, silent.callFor), job, { attempt: 3 }))
    assert.equal(third.delayMs, 4 * 60_000)
    const busy = deepCrm(() => refusedWith('RATE_LIMITED'))
    await retryOf(writeNewsletterConsent(depsOf(fixture, busy.callFor), job, { attempt: 2 }))
    // A deployment that cannot sign a subject call reaches no DeepCRM at all.
    await retryOf(writeNewsletterConsent(depsOf(fixture, () => null), job, { attempt: 1 }))
    assert.equal((await rowOf(fixture, signup.id)).state, 'confirmed', 'still waiting while it is asked again')

    await writeNewsletterConsent(depsOf(fixture, silent.callFor), job, { attempt: 13 })
    const row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.blockedCode], ['blocked', 'unavailable'])

    // An unsubscribe nobody could write for a day is given up on, and nothing else changes.
    await writeNewsletterConsent(depsOf(fixture, silent.callFor), jobOf(fixture, {
      email: 'petr@example.com', source: 'unsubscribe', state: 'declined',
    }), { attempt: 13 })
  })
})

runDatabaseTest('a team without a CRM writes nothing', async () => {
  await withNewsletter(async (fixture) => {
    const { id: formId } = await fixture.prisma.newsletterSignupForm.create({ data: {
      fields: DEEPCRM_FIELDS, listId: fixture.listId, name: 'Footer', organizationId: fixture.organizationId,
      teamId: fixture.teamId, title: 'News',
    } })
    const signup = await signupOf(fixture, formId)
    const crm = deepCrm(() => completed({ record_id: 'never' }))
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), jobOf(fixture, {
      email: signup.email, signupId: signup.id, source: 'signup_form', state: 'not_confirmed',
    }), { attempt: 1 })
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), jobOf(fixture, {
      email: 'petr@example.com', source: 'unsubscribe', state: 'declined',
    }), { attempt: 1 })
    assert.equal(crm.calls.length, 0)
    const row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.authorityId, row.providerRecordId], ['pending', null, null])
  })
})

/** HubSpot's API as the worker reaches it: every request kept, each answered from the test's own contacts. */
const hubSpot = () => {
  const requests: Array<{ authorization: string | null; body: unknown; method: string; path: string }> = []
  const properties = new Set<string>()
  const contacts = new Map<string, { email: string; properties: Record<string, string> }>()
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const fetchImpl = (async (input: URL, init: RequestInit) => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    requests.push({ authorization: new Headers(init.headers).get('authorization'), body, method, path: url.pathname })
    if (method === 'POST' && url.pathname === '/crm/v3/objects/contacts/search') {
      type Search = { filterGroups: Array<{ filters: Array<{ value: string }> }> }
      const email = (body as Search).filterGroups[0]?.filters[0]?.value
      return json(200, { results: [...contacts].filter(([, contact]) => contact.email === email)
        .map(([id, contact]) => ({ id, properties: contact.properties })) })
    }
    const property = /^\/crm\/v3\/properties\/contacts\/(.+)$/.exec(url.pathname)?.[1]
    if (method === 'GET' && property) return properties.has(property) ? json(200, { name: property }) : new Response(null, { status: 404 })
    if (method === 'POST' && url.pathname === '/crm/v3/properties/contacts') {
      properties.add(String((body as { name: string }).name))
      return json(201, body)
    }
    if (method === 'POST' && url.pathname === '/crm/v3/objects/contacts') {
      const id = `hs-${contacts.size + 1}`
      const values = (body as { properties: Record<string, string> }).properties
      contacts.set(id, { email: values.email ?? '', properties: values })
      return json(201, { id })
    }
    const updated = /^\/crm\/v3\/objects\/contacts\/(.+)$/.exec(url.pathname)?.[1]
    if (method === 'PATCH' && updated && contacts.has(updated)) {
      const contact = contacts.get(updated)!
      Object.assign(contact.properties, (body as { properties: Record<string, string> }).properties)
      return json(200, { id: updated })
    }
    return new Response(null, { status: 404 })
  }) as unknown as ConsentWriteDeps['hubSpotFetch']
  return { contacts, fetchImpl, properties, requests }
}

runDatabaseTest('on HubSpot the contact is found or made, the three properties made once, and a later act kept', async () => {
  await withNewsletter(async (fixture) => {
    const authority = await fixture.prisma.commsCrmAuthority.create({ data: {
      connectionRef: 'secret_hubspot_authority', organizationId: fixture.organizationId, provider: 'hubspot',
      providerAccountId: '12345', teamId: fixture.teamId,
    } })
    const { id: formId } = await fixture.prisma.newsletterSignupForm.create({ data: {
      fields: HUBSPOT_FIELDS, listId: fixture.listId, name: 'Footer', organizationId: fixture.organizationId,
      teamId: fixture.teamId, title: 'News',
    } })
    const signup = await signupOf(fixture, formId)
    const portal = hubSpot()
    const deps = depsOf(fixture, () => null, {
      hubSpotFetch: portal.fetchImpl,
      resolveSecret: async (ref) => (ref === 'secret_hubspot_authority' ? 'hubspot-token' : null),
    })

    await writeNewsletterConsent(deps, jobOf(fixture, {
      at: '2026-10-16T10:00:00.000Z', email: signup.email, signupId: signup.id, source: 'signup_form', state: 'not_confirmed',
    }), { attempt: 1 })
    assert.ok(portal.requests.every((entry) => entry.authorization === 'Bearer hubspot-token'), 'the team\'s own token')
    assert.deepEqual([...portal.properties].sort(), Object.values(HUBSPOT_CONSENT_PROPERTIES).map((p) => p.name).sort())
    assert.deepEqual(portal.contacts.get('hs-1')?.properties, {
      email: signup.email, firstname: 'Jana', lastname: 'Nováková',
      nessie_marketing_consent: 'not_confirmed', nessie_marketing_consent_at: '2026-10-16T10:00:00.000Z',
      nessie_marketing_consent_source: 'signup_form',
    }, 'made from the form\'s own fields with the consent beside them')
    let row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.authorityId, row.providerRecordId], ['pending', authority.id, 'hs-1'])

    await fixture.prisma.newsletterSignup.update({ where: { id: signup.id }, data: { confirmedAt: new Date(), state: 'confirmed' } })
    await writeNewsletterConsent(deps, jobOf(fixture, {
      at: '2026-10-16T10:05:00.000Z', email: signup.email, signupId: signup.id, source: 'signup_form', state: 'confirmed',
    }), { attempt: 1 })
    row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.providerRecordId], ['added', 'hs-1'])
    assert.equal(portal.contacts.size, 1, 'found, not made twice')
    assert.equal(portal.contacts.get('hs-1')?.properties.nessie_marketing_consent, 'confirmed')
    const propertyMade = portal.requests.filter((entry) => entry.method === 'POST' && entry.path === '/crm/v3/properties/contacts')
    assert.equal(propertyMade.length, 3, 'each property is made once')

    // An unsubscribe whose job ran late, after a later act: the later one stands.
    const before = portal.requests.length
    await writeNewsletterConsent(deps, jobOf(fixture, {
      at: '2026-10-16T09:00:00.000Z', email: signup.email, source: 'unsubscribe', state: 'declined',
    }), { attempt: 1 })
    assert.equal(portal.contacts.get('hs-1')?.properties.nessie_marketing_consent, 'confirmed')
    assert.ok(!portal.requests.slice(before).some((entry) => entry.method === 'PATCH'))
    await writeNewsletterConsent(deps, jobOf(fixture, {
      at: '2026-10-16T12:00:00.000Z', email: signup.email, source: 'unsubscribe', state: 'declined',
    }), { attempt: 1 })
    assert.deepEqual(portal.contacts.get('hs-1')?.properties.nessie_marketing_consent, 'declined')
    assert.equal(portal.contacts.get('hs-1')?.properties.nessie_marketing_consent_source, 'unsubscribe')

    // Somebody HubSpot has never heard of leaving: nothing to write on, nothing made.
    await writeNewsletterConsent(deps, jobOf(fixture, { email: 'nobody@example.com', source: 'unsubscribe', state: 'declined' }),
      { attempt: 1 })
    assert.equal(portal.contacts.size, 1)
  })
})
