import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import { SmtpError, type OutboundEmail } from '@nessie/agent-mail'
import type { McpToolResult } from '@nessie/mcp-client'
import { QueueRetryAfterError } from '@nessie/runtime'
import { NEWSLETTER_CONSENT_NO_ACT_AT, type ContactFormField } from '@nessie/schemas'
import { confirmContactFormMarketing, verifyContactFormMarketingToken } from '@nessie/team-admin'

import { handleContactFormSubmitted, type FormSubmittedDeps } from '../../src/control/contact/form-submitted.js'
import { sendContactFormMarketingConfirmation } from '../../src/control/contact/marketing-confirmation.js'
import { forgetOldContactFormSubmissions, lapseContactFormMarketing } from '../../src/control/contact/sweep.js'
import type { DeepCrmSubjectCallFor } from '../../src/control/newsletter/consent-deepcrm.js'
import { writeNewsletterConsent } from '../../src/control/newsletter/consent-write.js'
import type { MailboxMessageDeliver } from '../../src/control/newsletter/mailbox-send.js'
import { forgetPublicFormIpAddresses } from '../../src/control/newsletter/signup-sweep.js'
import {
  NEWSLETTER_ENCRYPTION,
  NEWSLETTER_ORIGINS,
  NEWSLETTER_SECRET,
  withNewsletter,
  type NewsletterFixture,
} from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * A contact form's jobs (docs/standards/contact-forms.md → "After a submit",
 * "The emails"): each submission's CRM record and list membership, the note to
 * the team, the marketing confirmation email, the consent a pressed link
 * writes, and the sweep — over the newsletter fixture's team, mailbox and
 * list, with DeepCRM and the mail server as functions; legacy HubSpot writes refuse.
 */

type Sent = Omit<OutboundEmail, 'fromAddress'>

const FIELDS: ContactFormField[] = [
  { help: '', kind: 'email', label: 'Email', options: [], propertyKey: 'emails', required: true, tag: 'EMAIL' },
  { help: '', kind: 'text', label: 'First name', options: [], propertyKey: 'name', required: false, tag: 'FNAME' },
  { help: '', kind: 'text', label: 'Last name', options: [], propertyKey: 'name', required: false, tag: 'LNAME' },
  { help: '', kind: 'phone', label: 'Phone', options: [], propertyKey: 'phone', required: false, tag: 'PHONE' },
  { help: '', kind: 'textarea', label: 'Message', options: [], propertyKey: null, required: true, tag: 'MESSAGE' },
  {
    help: '', kind: 'checkboxes', label: 'Days', options: [{ label: 'Monday', value: 'mon' }, { label: 'Friday', value: 'fri' }],
    propertyKey: null, required: false, tag: 'DAYS',
  },
  { help: '', kind: 'consent', label: 'Send me news', options: [], propertyKey: null, required: false, tag: 'MARKETING' },
]

const deepCrmAuthority = (fixture: NewsletterFixture) => fixture.prisma.commsCrmAuthority.create({ data: {
  connectionRef: 'deepcrm-catalog', displayNameAttribute: 'name', emailAttribute: 'emails',
  externalOrgId: randomUUID(), externalTeamId: randomUUID(), objectType: 'person',
  organizationId: fixture.organizationId, provider: 'deepcrm', teamId: fixture.teamId,
} })

const formOf = (fixture: NewsletterFixture, overrides: Partial<Prisma.ContactFormUncheckedCreateInput> = {}) =>
  fixture.prisma.contactForm.create({ data: {
    buttonLabel: 'Send', fields: FIELDS, language: 'en-GB', listId: fixture.listId, name: 'Contact us',
    notifyConnectionId: fixture.mailboxId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    title: 'Get in touch', ...overrides,
  } })

const submissionOf = async (
  fixture: NewsletterFixture,
  formId: string,
  overrides: Partial<Prisma.ContactFormSubmissionUncheckedCreateInput> = {},
) => {
  const email = `jana-${randomUUID().slice(0, 8)}@example.com`
  return fixture.prisma.contactFormSubmission.create({ data: {
    email, formId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    values: {
      DAYS: ['mon', 'fri'], EMAIL: email, FNAME: 'Jana', LNAME: 'Nováková', MESSAGE: 'Do you roast decaf?\nThanks!',
      PHONE: '+420 600 000 000',
    },
    ...overrides,
  } })
}

const rowOf = (fixture: NewsletterFixture, id: string) =>
  fixture.prisma.contactFormSubmission.findUniqueOrThrow({ where: { id } })

const completed = (structured: Record<string, unknown>): McpToolResult =>
  ({ content: [], isError: false, structuredContent: structured })

const deepCrm = (answer: () => McpToolResult | Promise<McpToolResult>) => {
  const calls: Array<{ args: Record<string, unknown>; tool: string }> = []
  const callFor: DeepCrmSubjectCallFor = () => async (tool, args) => {
    calls.push({ args, tool })
    return answer()
  }
  return { callFor, calls }
}

const mailServer = (answer: (email: Sent) => void | Promise<void> = () => undefined) => {
  const accepted: Sent[] = []
  const deliver: MailboxMessageDeliver = async (_sender, email) => {
    await answer(email)
    accepted.push(email)
  }
  return { accepted, deliver }
}

const depsOf = (
  fixture: NewsletterFixture, crm: ReturnType<typeof deepCrm>, server: ReturnType<typeof mailServer>,
  extra: Partial<FormSubmittedDeps> = {},
): FormSubmittedDeps => ({
  deepCrmCall: crm.callFor, deliver: server.deliver, encryptionSecret: NEWSLETTER_ENCRYPTION,
  prisma: fixture.prisma, resolveSecret: async () => null, ...extra,
})

const retryOf = async (work: Promise<void>): Promise<QueueRetryAfterError> => {
  try {
    await work
  } catch (error) {
    if (error instanceof QueueRetryAfterError) return error
    throw error
  }
  throw new Error('The job was expected to ask the queue to try again.')
}

runDatabaseTest('a submission writes or matches its record, asserting no consent, joins the list and tells the team', async () => {
  await withNewsletter(async (fixture) => {
    const authority = await deepCrmAuthority(fixture)
    const form = await formOf(fixture)
    const submission = await submissionOf(fixture, form.id, { marketing: 'pending' })
    const crm = deepCrm(() => completed({
      at: NEWSLETTER_CONSENT_NO_ACT_AT, created: true, previous_state: null, record_id: 'person-1',
      state: 'not_confirmed', suppressed: false,
    }))
    const server = mailServer()
    await handleContactFormSubmitted(depsOf(fixture, crm, server),
      { submissionId: submission.id, teamId: fixture.teamId }, { attempt: 1 })

    assert.equal(crm.calls.length, 1)
    const [call] = crm.calls
    assert.equal(call?.tool, 'crm_consent_set')
    assert.deepEqual({ ...call?.args, idempotency_key: 'key' }, {
      // The epoch, which never replaces an act the person made, and the state DeepCRM defaults to.
      at: NEWSLETTER_CONSENT_NO_ACT_AT,
      create: { data: { name: { full: 'Jana Nováková' }, phone: '+420 600 000 000' } },
      email: submission.email, idempotency_key: 'key', object_type: 'person', source: 'contact_form',
      state: 'not_confirmed',
    })
    const row = await rowOf(fixture, submission.id)
    assert.deepEqual([row.authorityId, row.providerRecordId, row.recordBlockedCode], [authority.id, 'person-1', null])
    assert.ok(row.recordSettledAt)
    const members = await fixture.prisma.commsContactListMember.findMany({ where: { listId: fixture.listId } })
    assert.deepEqual(members.map((member) => [member.authorityId, member.providerRecordId, member.addedByUserId]),
      [[authority.id, 'person-1', null]])
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { contactSubmissionId: submission.id },
    }), 0, 'list membership before marketing confirmation does not alert')

    assert.equal(server.accepted.length, 1)
    const [note] = server.accepted
    assert.deepEqual(note?.to, [fixture.address], 'to the notify mailbox itself')
    assert.equal(note?.replyTo, submission.email)
    assert.equal(note?.subject, 'Get in touch: a message from Jana Nováková')
    assert.match(note?.text ?? '', /Jana Nováková wrote through "Get in touch"\./)
    assert.match(note?.text ?? '', /Message:\nDo you roast decaf\?\nThanks!/)
    assert.match(note?.text ?? '', /Days:\nMonday, Friday/)
    assert.match(note?.text ?? '', /They also asked for news and offers/)
    assert.match(note?.html ?? '', /Do you roast decaf\?/)
    assert.ok(row.notifiedAt)
    assert.equal(row.notifyClaimedAt, null)

    // The job again changes nothing and sends nothing.
    await handleContactFormSubmitted(depsOf(fixture, crm, server),
      { submissionId: submission.id, teamId: fixture.teamId }, { attempt: 2 })
    assert.equal(crm.calls.length, 1)
    assert.equal(server.accepted.length, 1)
    assert.equal((await confirmContactFormMarketing(fixture.prisma, submission.id))?.outcome, 'confirmed')
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { contactSubmissionId: submission.id },
    }), 1, 'confirming after record settlement creates one event')
    assert.equal((await confirmContactFormMarketing(fixture.prisma, submission.id))?.outcome, 'already')
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { contactSubmissionId: submission.id },
    }), 1)
    await fixture.prisma.queueJob.deleteMany({ where: {
      idempotencyKey: { startsWith: `newsletter-consent:${fixture.teamId}:` },
    } })
  })
})

runDatabaseTest('contact marketing confirmed before record settlement creates one subscriber event', async () => {
  await withNewsletter(async (fixture) => {
    await deepCrmAuthority(fixture)
    const form = await formOf(fixture)
    const submission = await submissionOf(fixture, form.id, { marketing: 'pending' })
    assert.equal((await confirmContactFormMarketing(fixture.prisma, submission.id))?.outcome, 'confirmed')
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { contactSubmissionId: submission.id },
    }), 0, 'confirmation alone is not a new list membership')
    const crm = deepCrm(() => completed({
      at: NEWSLETTER_CONSENT_NO_ACT_AT, created: true, previous_state: null,
      record_id: 'person-before-settle', state: 'confirmed', suppressed: false,
    }))
    const server = mailServer()
    const job = { submissionId: submission.id, teamId: fixture.teamId }
    await handleContactFormSubmitted(depsOf(fixture, crm, server), job, { attempt: 1 })
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { contactSubmissionId: submission.id },
    }), 1, 'the new list membership creates the event after confirmation')
    await handleContactFormSubmitted(depsOf(fixture, crm, server), job, { attempt: 2 })
    assert.equal((await confirmContactFormMarketing(fixture.prisma, submission.id))?.outcome, 'already')
    assert.equal(await fixture.prisma.newsletterSubscriberEvent.count({
      where: { contactSubmissionId: submission.id },
    }), 1, 'either replay order remains one event')
    await fixture.prisma.queueJob.deleteMany({ where: {
      idempotencyKey: { startsWith: `newsletter-consent:${fixture.teamId}:` },
    } })
  })
})

runDatabaseTest('a CRM that does not answer is asked again, and the team is told meanwhile', async () => {
  await withNewsletter(async (fixture) => {
    await deepCrmAuthority(fixture)
    const form = await formOf(fixture)
    const submission = await submissionOf(fixture, form.id)
    const job = { submissionId: submission.id, teamId: fixture.teamId }
    let up = false
    const crm = deepCrm(() => {
      if (!up) throw new Error('DeepCRM did not answer')
      return completed({ record_id: 'person-2' })
    })
    const server = mailServer()
    const retry = await retryOf(handleContactFormSubmitted(depsOf(fixture, crm, server), job, { attempt: 1 }))
    assert.equal(retry.delayMs, 60_000)
    assert.equal(server.accepted.length, 1, 'the note does not wait for the CRM')
    assert.equal((await rowOf(fixture, submission.id)).recordSettledAt, null)

    up = true
    await handleContactFormSubmitted(depsOf(fixture, crm, server), job, { attempt: 2 })
    assert.equal((await rowOf(fixture, submission.id)).providerRecordId, 'person-2')
    assert.equal(server.accepted.length, 1, 'sent once')

    // After a day of asking, the CRM step is given up as unavailable; the submission stays.
    const later = await submissionOf(fixture, form.id)
    up = false
    await handleContactFormSubmitted(depsOf(fixture, crm, server),
      { submissionId: later.id, teamId: fixture.teamId }, { attempt: 50 })
    const given = await rowOf(fixture, later.id)
    assert.deepEqual([given.recordBlockedCode, given.providerRecordId], ['unavailable', null])
  })
})

runDatabaseTest('a refusal, a team with no CRM and a form with no mailbox each keep the submission', async () => {
  await withNewsletter(async (fixture) => {
    const silent = await formOf(fixture, { notifyConnectionId: null })
    const server = mailServer()
    const crm = deepCrm(() => completed({ record_id: 'never' }))
    const alone = await submissionOf(fixture, silent.id)
    await handleContactFormSubmitted(depsOf(fixture, crm, server),
      { submissionId: alone.id, teamId: fixture.teamId }, { attempt: 1 })
    const kept = await rowOf(fixture, alone.id)
    assert.ok(kept.recordSettledAt, 'no CRM: nothing to write to')
    assert.equal(kept.providerRecordId, null)
    assert.equal(kept.notifySkipped, 'noMailbox')
    assert.equal(server.accepted.length, 0)
    assert.equal(crm.calls.length, 0)

    await deepCrmAuthority(fixture)
    const refusing = deepCrm(() => ({ content: [], isError: true, structuredContent: { code: 'DUPLICATE_FOUND', message: 'No.' } }))
    const form = await formOf(fixture)
    const twice = await submissionOf(fixture, form.id)
    await handleContactFormSubmitted(depsOf(fixture, refusing, server),
      { submissionId: twice.id, teamId: fixture.teamId }, { attempt: 1 })
    assert.equal((await rowOf(fixture, twice.id)).recordBlockedCode, 'duplicate')
    assert.equal(server.accepted.length, 1)

    // The address refused for good: noted, never tried again.
    const bounced = await submissionOf(fixture, form.id)
    const refusingMail = mailServer(() => {
      throw new SmtpError('No such user', 550, 'recipient', false, { enhanced: '5.1.1', reply: '550 5.1.1 No such user', stage: 'rcpt' })
    })
    await handleContactFormSubmitted(depsOf(fixture, refusing, refusingMail),
      { submissionId: bounced.id, teamId: fixture.teamId }, { attempt: 1 })
    assert.equal((await rowOf(fixture, bounced.id)).notifySkipped, 'refused')

    // Another team's job, or one whose submission is gone, does nothing.
    await handleContactFormSubmitted(depsOf(fixture, crm, server),
      { submissionId: randomUUID(), teamId: fixture.teamId }, { attempt: 1 })
    await handleContactFormSubmitted(depsOf(fixture, crm, server),
      { submissionId: twice.id, teamId: randomUUID() }, { attempt: 1 })
    assert.equal(server.accepted.length, 1)
  })
})

runDatabaseTest('a legacy HubSpot authority cannot receive a contact-form write', async () => {
  await withNewsletter(async (fixture) => {
    const authority = await fixture.prisma.commsCrmAuthority.create({ data: {
      connectionRef: 'secret_hubspot_authority', organizationId: fixture.organizationId, provider: 'hubspot',
      providerAccountId: '12345', teamId: fixture.teamId,
    } })
    const form = await formOf(fixture, { notifyConnectionId: null })
    const submission = await submissionOf(fixture, form.id)
    const crm = deepCrm(() => { throw new Error('Legacy record IDs must not be sent to DeepCRM') })
    let credentialReads = 0
    let hubSpotCalls = 0
    const deps = depsOf(fixture, crm, mailServer(), {
      hubSpotFetch: async () => { hubSpotCalls += 1; throw new Error('HubSpot is agent-only') },
      resolveSecret: async () => { credentialReads += 1; return 'unused-legacy-token' },
    })
    const job = { submissionId: submission.id, teamId: fixture.teamId }
    const retry = await retryOf(handleContactFormSubmitted(deps, job, { attempt: 1 }))
    assert.equal(retry.delayMs, 60_000)
    const pending = await rowOf(fixture, submission.id)
    assert.deepEqual([pending.providerRecordId, pending.recordSettledAt], [null, null])
    await handleContactFormSubmitted(deps, job, { attempt: 50 })
    const blocked = await rowOf(fixture, submission.id)
    assert.deepEqual([blocked.recordBlockedCode, blocked.providerRecordId], ['unavailable', null])
    assert.deepEqual([credentialReads, hubSpotCalls, crm.calls.length], [0, 0, 0])
    assert.equal((await fixture.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })).provider, 'hubspot')
  })
})

runDatabaseTest('a ticked box’s confirmation email carries its one link, through the notify mailbox', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const submission = await submissionOf(fixture, form.id, { marketing: 'pending' })
    const server = mailServer()
    const deps = {
      deliver: server.deliver, encryptionSecret: NEWSLETTER_ENCRYPTION, origins: () => NEWSLETTER_ORIGINS,
      prisma: fixture.prisma, secret: NEWSLETTER_SECRET,
    }
    await sendContactFormMarketingConfirmation(deps, { submissionId: submission.id, teamId: fixture.teamId },
      { attempt: 1 })
    assert.equal(server.accepted.length, 1)
    const [email] = server.accepted
    assert.deepEqual(email?.to, [submission.email])
    assert.equal(email?.subject, 'Confirm your email for news from Get in touch')
    const link = /https:\/\/api\.nessie\.test\/api\/contact\/confirm\/([^\s"]+)/.exec(email?.text ?? '')
    assert.ok(link)
    assert.equal(verifyContactFormMarketingToken(link[1]!, NEWSLETTER_SECRET), submission.id)
    assert.equal(email?.listUnsubscribe, undefined)
    const row = await rowOf(fixture, submission.id)
    assert.ok(row.marketingSentAt)
    assert.equal(row.marketingClaimedAt, null)
    await sendContactFormMarketingConfirmation(deps, { submissionId: submission.id, teamId: fixture.teamId },
      { attempt: 2 })
    assert.equal(server.accepted.length, 1, 'sent once')

    // A form with no mailbox sends nothing and says why; a box not ticked is nothing to ask.
    const silent = await formOf(fixture, { notifyConnectionId: null })
    const waiting = await submissionOf(fixture, silent.id, { marketing: 'pending' })
    await sendContactFormMarketingConfirmation(deps,
      { submissionId: waiting.id, teamId: fixture.teamId }, { attempt: 1 })
    assert.equal((await rowOf(fixture, waiting.id)).marketingSkipped, 'noMailbox')
    const unticked = await submissionOf(fixture, form.id)
    await sendContactFormMarketingConfirmation(deps,
      { submissionId: unticked.id, teamId: fixture.teamId }, { attempt: 1 })
    assert.equal(server.accepted.length, 1)
    assert.equal((await rowOf(fixture, unticked.id)).marketingSkipped, null)

    // A server that says "not now" is asked again.
    const busy = await submissionOf(fixture, form.id, { marketing: 'pending' })
    const notNow = mailServer(() => {
      throw new SmtpError('Try later', 451, 'transient', false, { enhanced: '4.7.1', reply: '451 4.7.1 Try later', stage: 'rcpt' })
    })
    const retry = await retryOf(sendContactFormMarketingConfirmation({ ...deps, deliver: notNow.deliver },
      { submissionId: busy.id, teamId: fixture.teamId }, { attempt: 1 }))
    assert.equal(retry.delayMs, 60_000)
    const released = await rowOf(fixture, busy.id)
    assert.deepEqual([released.marketingClaimedAt, released.marketingSentAt, released.marketingSkipped],
      [null, null, null])
  })
})

runDatabaseTest('a pressed link writes consent from contact_form and makes the record from the submission', async () => {
  await withNewsletter(async (fixture) => {
    const authority = await deepCrmAuthority(fixture)
    const form = await formOf(fixture)
    const submission = await submissionOf(fixture, form.id, { marketing: 'confirmed' })
    const crm = deepCrm(() => completed({ record_id: 'person-9' }))
    const at = new Date().toISOString()
    await writeNewsletterConsent({ deepCrmCall: crm.callFor, prisma: fixture.prisma,
      resolveSecret: async () => null }, {
      at, email: submission.email, source: 'contact_form', state: 'confirmed', submissionId: submission.id,
      teamId: fixture.teamId,
    }, { attempt: 1 })
    const [call] = crm.calls
    assert.equal(call?.args.state, 'confirmed')
    assert.equal(call?.args.source, 'contact_form')
    assert.equal(call?.args.at, at)
    assert.deepEqual(call?.args.create, {
      data: { name: { full: 'Jana Nováková' }, phone: '+420 600 000 000' },
    })
    const row = await rowOf(fixture, submission.id)
    assert.deepEqual([row.authorityId, row.providerRecordId], [authority.id, 'person-9'])
    assert.equal(await fixture.prisma.commsContactListMember.count({
      where: { listId: fixture.listId, providerRecordId: 'person-9' },
    }), 1)

    // A job whose submission is no longer confirmed says nothing.
    const other = await submissionOf(fixture, form.id, { marketing: 'lapsed' })
    await writeNewsletterConsent({ deepCrmCall: crm.callFor, prisma: fixture.prisma,
      resolveSecret: async () => null }, {
      at, email: other.email, source: 'contact_form', state: 'confirmed', submissionId: other.id, teamId: fixture.teamId,
    }, { attempt: 1 })
    assert.equal(crm.calls.length, 1)
  })
})

runDatabaseTest('the sweep lapses unpressed marketing confirmations and forgets year-old submissions', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const day = 24 * 60 * 60_000
    const old = (days: number) => new Date(Date.now() - days * day)
    const due = await submissionOf(fixture, form.id, { createdAt: old(31), marketing: 'pending' })
    const fresh = await submissionOf(fixture, form.id, { createdAt: old(29), marketing: 'pending' })
    const sending = await submissionOf(fixture, form.id, {
      createdAt: old(31), marketing: 'pending', marketingClaimedAt: new Date(),
    })
    const confirmed = await submissionOf(fixture, form.id, { createdAt: old(31), marketing: 'confirmed' })
    const yearOld = await submissionOf(fixture, form.id, { createdAt: old(366) })
    const kept = await submissionOf(fixture, form.id, { createdAt: old(364) })

    // Every replica may tick at once: the rows are split, never written twice.
    await Promise.all([lapseContactFormMarketing(fixture.prisma), lapseContactFormMarketing(fixture.prisma)])
    await Promise.all([forgetOldContactFormSubmissions(fixture.prisma),
      forgetOldContactFormSubmissions(fixture.prisma)])
    const marketing = async (id: string) =>
      (await fixture.prisma.contactFormSubmission.findUnique({ where: { id } }))?.marketing
    assert.equal(await marketing(due.id), 'lapsed')
    assert.equal(await marketing(fresh.id), 'pending')
    assert.equal(await marketing(sending.id), 'pending', 'a live worker is sending it')
    assert.equal(await marketing(confirmed.id), 'confirmed')
    assert.equal(await fixture.prisma.contactFormSubmission.count({ where: { id: yearOld.id } }), 0)
    assert.equal(await fixture.prisma.contactFormSubmission.count({ where: { id: kept.id } }), 1)
  })
})

runDatabaseTest('the sweep clears an IP address after thirty days and keeps the submission', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const old = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000)
    const due = await submissionOf(fixture, form.id, { createdAt: old(31), ipAddress: '192.0.2.1' })
    const kept = await submissionOf(fixture, form.id, { createdAt: old(29), ipAddress: '192.0.2.1' })
    await Promise.all([forgetPublicFormIpAddresses(fixture.prisma), forgetPublicFormIpAddresses(fixture.prisma)])
    const ipOf = async (id: string) =>
      (await fixture.prisma.contactFormSubmission.findUniqueOrThrow({ where: { id } })).ipAddress
    assert.equal(await ipOf(due.id), null)
    assert.equal(await ipOf(kept.id), '192.0.2.1')
  })
})

runDatabaseTest('pointing a form at another list leaves a waiting submission on the list it was sent to', async () => {
  await withNewsletter(async (fixture) => {
    await deepCrmAuthority(fixture)
    const form = await formOf(fixture)
    const submission = await submissionOf(fixture, form.id, { marketing: 'pending' })
    const other = await fixture.prisma.commsContactList.create({ data: {
      consentRequired: true, name: 'Another list', organizationId: fixture.organizationId, teamId: fixture.teamId,
    } })
    const stop = (scopeKey: string) => fixture.prisma.newsletterSuppression.create({ data: {
      email: submission.email, kind: 'unsubscribed', organizationId: fixture.organizationId, scopeKey,
      teamId: fixture.teamId,
    } })
    await stop(fixture.listId)
    await stop(other.id)
    await fixture.prisma.contactForm.update({ where: { id: form.id }, data: { listId: other.id } })

    const crm = deepCrm(() => completed({ record_id: 'person-moved' }))
    await handleContactFormSubmitted(depsOf(fixture, crm, mailServer()),
      { submissionId: submission.id, teamId: fixture.teamId }, { attempt: 1 })
    const members = await fixture.prisma.commsContactListMember.findMany({
      where: { providerRecordId: 'person-moved' },
    })
    assert.deepEqual(members.map((member) => member.listId), [fixture.listId])
    assert.equal((await confirmContactFormMarketing(fixture.prisma, submission.id))?.outcome, 'confirmed')
    const stops = await fixture.prisma.newsletterSuppression.findMany({
      where: { email: submission.email, teamId: fixture.teamId }, select: { scopeKey: true },
    })
    assert.deepEqual(stops.map((row) => row.scopeKey), [other.id], 'the other list’s unsubscribe stands')
    await fixture.prisma.queueJob.deleteMany({ where: {
      idempotencyKey: { startsWith: `newsletter-consent:${fixture.teamId}:` },
    } })
  })
})
