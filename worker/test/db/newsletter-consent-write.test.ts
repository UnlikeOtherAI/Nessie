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
import type { DeepCrmSubjectCallFor } from '../../src/control/newsletter/deepcrm-subject.js'
import { writeNewsletterConsent, type ConsentWriteDeps } from '../../src/control/newsletter/consent-write.js'
import { withNewsletter, type NewsletterFixture } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * A person's marketing consent written into their team's CRM on their own act
 * (docs/standards/newsletter-signup-forms.md): the job over the newsletter
 * fixture's team and list, with DeepCRM's subject call captured. Historical
 * HubSpot bindings never cause an external request.
 */

const field = (overrides: Partial<NewsletterSignupField> & Pick<NewsletterSignupField, 'propertyKey' | 'tag'>) =>
  ({ help: '', kind: 'text', label: overrides.tag, options: [], required: false, ...overrides }) as NewsletterSignupField

const DEEPCRM_FIELDS: NewsletterSignupField[] = [
  field({ kind: 'email', propertyKey: 'emails', required: true, tag: 'EMAIL' }),
  field({ propertyKey: 'name', tag: 'FNAME' }),
  field({ propertyKey: 'name', tag: 'LNAME' }),
  field({ propertyKey: 'company', tag: 'COMPANY' }),
  field({ kind: 'phone', propertyKey: 'phones', tag: 'PHONE' }),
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
      COMPANY: ' Acme Coffee ', EMAIL: email, FNAME: 'Jana', LNAME: 'Nováková', PHONE: '+420 600 000 000', TOPIC: 'beans',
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
const deepCrm = (answer: (args: Record<string, unknown>, tool: string) => McpToolResult | Promise<McpToolResult>) => {
  type Call = { args: Record<string, unknown>; team: { externalOrgId: string; externalTeamId: string }; tool: string }
  const calls: Call[] = []
  const callFor: DeepCrmSubjectCallFor = (team) => async (tool, args) => {
    calls.push({ args, team, tool })
    return answer(args, tool)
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
    const crm = deepCrm((_args, tool) => completed(tool === 'crm_intake_submit'
      ? { outcome: 'created', record_id: 'person-1' }
      : { at: new Date().toISOString(), created: false, previous_state: 'not_confirmed', record_id: 'person-1',
          state: 'confirmed', suppressed: false }))
    const signedUp = jobOf(fixture, {
      at: '2026-10-16T10:00:00.000Z', email: signup.email, formId: seeded.formId, signupId: signup.id,
      source: 'signup_form', state: 'not_confirmed',
    })

    await writeNewsletterConsent(depsOf(fixture, crm.callFor), signedUp, { attempt: 1 })
    assert.match(String(crm.calls[0]?.args.idempotency_key), /^nessie-intake-[0-9a-f]{40}$/)
    assert.deepEqual(crm.calls.map((call) => ({ ...call, args: { ...call.args, idempotency_key: 'key' } })), [{
      args: {
        activity: { kind: 'custom', occurred_at: '2026-10-16T10:00:00.000Z', subject: 'Footer' },
        consent: { at: '2026-10-16T10:00:00.000Z', source: 'signup_form', state: 'not_confirmed' },
        data: { company: 'Acme Coffee', name: { full: 'Jana Nováková' }, topic: 'beans' },
        email: signup.email,
        idempotency_key: 'key',
        object_type: 'person',
        phone: '+420 600 000 000',
        // The form, by its name: what tells people of several forms on one list apart.
        source: { id: seeded.formId, kind: 'signup_form', name: 'Footer' },
      },
      team: { externalOrgId: seeded.orgRef, externalTeamId: seeded.teamRef },
      tool: 'crm_intake_submit',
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
    assert.equal(crm.calls[1]?.tool, 'crm_consent_set')
    assert.deepEqual(crm.calls[1]?.args, {
      // The name and the email are all a consent write may make a person from.
      at: '2026-10-16T10:05:00.000Z', create: { data: { name: { full: 'Jana Nováková' } } }, email: signup.email,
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
      const signup = await signupOf(fixture, seeded.formId, {
        authorityId: seeded.authorityId, confirmedAt: new Date(), providerRecordId: null, state: 'confirmed',
      })
      const crm = deepCrm((_args, tool) => tool === 'crm_intake_submit'
        ? completed({ outcome: 'pending', record_id: null }) : answer)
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

runDatabaseTest('a value the CRM will not take is left out, and the person still gets in', async () => {
  await withNewsletter(async (fixture) => {
    const seeded = await seedDeepCrm(fixture)
    const signup = await signupOf(fixture, seeded.formId)
    const name = `${'n'.repeat(119)}\u{1F600}`
    await fixture.prisma.newsletterSignupForm.update({ data: { name }, where: { id: seeded.formId } })
    const crm = deepCrm((args) => {
      const refuse = (extra: Record<string, unknown>): McpToolResult =>
        ({ content: [], isError: true, structuredContent: { message: 'No.', ...extra } })
      const data = args.data as Record<string, unknown>
      if ('phone' in args) return refuse({ code: 'VALIDATION_FAILED', issues: [{ message: 'No.', path: '/phone' }] })
      if ('topic' in data) return refuse({ code: 'VALIDATION_FAILED', issues: [{ message: 'No.', path: '/data/topic' }] })
      if ('company' in data) return refuse({ attribute: 'company', code: 'ATTRIBUTE_ARCHIVED' })
      return completed({ outcome: 'created', record_id: 'person-3' })
    })
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), jobOf(fixture, {
      email: signup.email, signupId: signup.id, source: 'signup_form', state: 'not_confirmed',
    }), { attempt: 1 })
    assert.equal(crm.calls.length, 4)
    assert.deepEqual(crm.calls[3]?.args.data, { name: { full: 'Jana Nováková' } })
    assert.deepEqual(crm.calls[3]?.args.source, { id: seeded.formId, kind: 'signup_form', name: 'n'.repeat(119) },
      'a long form name is not cut through an emoji')
    assert.equal(new Set(crm.calls.map((call) => call.args.idempotency_key)).size, 4, 'each try of other values is its own')
    const row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.blockedCode, row.providerRecordId], ['pending', null, 'person-3'])
  })
})

runDatabaseTest('a form whose list is gone writes the consent and blocks the signup as having no list', async () => {
  await withNewsletter(async (fixture) => {
    const seeded = await seedDeepCrm(fixture, { listId: null })
    const signup = await signupOf(fixture, seeded.formId, { confirmedAt: new Date(), state: 'confirmed' })
    const crm = deepCrm(() => completed({ created: true, outcome: 'created', record_id: 'person-2', state: 'confirmed' }))
    await writeNewsletterConsent(depsOf(fixture, crm.callFor), jobOf(fixture, {
      email: signup.email, signupId: signup.id, source: 'signup_form', state: 'confirmed',
    }), { attempt: 1 })
    const row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.blockedCode, row.authorityId, row.providerRecordId],
      ['blocked', 'noList', seeded.authorityId, 'person-2'])
    assert.deepEqual(crm.calls.map((call) => call.tool), ['crm_intake_submit', 'crm_consent_set'],
      'their consent is theirs whatever became of the list')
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
    // Nor does one whose DeepCRM does not let Nessie's app submit a form yet.
    await retryOf(writeNewsletterConsent(depsOf(fixture, deepCrm(() => { throw new Error('401') }).callFor), job, { attempt: 1 }))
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

runDatabaseTest('legacy HubSpot authority cannot receive automated consent writes', async () => {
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
    const deps = depsOf(fixture, () => null, {
      hubSpotFetch: async () => { throw new Error('HubSpot must only be called through an agent connector') },
      resolveSecret: async () => { throw new Error('Legacy credentials must not be read') },
    })
    await retryOf(writeNewsletterConsent(deps, jobOf(fixture, {
      at: '2026-10-16T10:00:00.000Z', email: signup.email, signupId: signup.id, source: 'signup_form', state: 'not_confirmed',
    }), { attempt: 1 }))
    const row = await rowOf(fixture, signup.id)
    assert.deepEqual([row.state, row.authorityId, row.providerRecordId], ['pending', null, null])
    assert.equal((await fixture.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })).provider, 'hubspot')
  })
})
