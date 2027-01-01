import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { MailDialError, SmtpError, type OutboundEmail, type SmtpStage } from '@nessie/agent-mail'
import { QueueRetryAfterError } from '@nessie/runtime'
import { NEWSLETTER_SIGNUP_LIMITS, type NewsletterSignupField } from '@nessie/schemas'
import { verifyNewsletterSignupToken } from '@nessie/team-admin'

import { SIGNUP_CONFIRMATION_STALE_CLAIM_MS } from '../../src/control/newsletter/pacing.js'
import {
  sendNewsletterSignupConfirmation,
  type SignupConfirmationDeliver,
  type SignupConfirmationRun,
} from '../../src/control/newsletter/signup-confirmation.js'
import { forgetNewsletterSignupLocations, forgetPublicFormIpAddresses } from '../../src/control/newsletter/signup-sweep.js'
import { sweepNewsletterCampaigns } from '../../src/control/newsletter/sweep.js'
import {
  NEWSLETTER_ENCRYPTION,
  NEWSLETTER_ORIGINS,
  NEWSLETTER_SECRET,
  assertNoForeignNewsletterWork,
  withNewsletter,
  type NewsletterFixture,
} from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * A signup form's confirmation email (docs/standards/newsletter-signup-forms.md): the job over the
 * newsletter fixture's team, mailbox and list, a
 * mail server that is a function, and the sweep that forgets the people who
 * never confirmed.
 */

type Sent = Omit<OutboundEmail, 'fromAddress'>

const EMAIL_FIELD: NewsletterSignupField = {
  help: '', kind: 'email', label: 'Email address', options: [], propertyKey: 'email', required: true, tag: 'EMAIL',
}

const formOf = (fixture: NewsletterFixture, overrides: Partial<Prisma.NewsletterSignupFormUncheckedCreateInput> = {}) =>
  fixture.prisma.newsletterSignupForm.create({ data: {
    buttonLabel: 'Subscribe', fields: [EMAIL_FIELD], language: 'en-GB', listId: fixture.listId, name: 'Footer',
    organizationId: fixture.organizationId, senderConnectionId: fixture.mailboxId, teamId: fixture.teamId,
    title: 'Monthly roast notes', ...overrides,
  } })

const signupOf = (
  fixture: NewsletterFixture,
  formId: string,
  overrides: Partial<Prisma.NewsletterSignupUncheckedCreateInput> = {},
) => {
  const email = `signup-${randomUUID().slice(0, 8)}@example.com`
  return fixture.prisma.newsletterSignup.create({ data: {
    confirmationCount: 1, email, formId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    values: { EMAIL: email }, ...overrides,
  } })
}

const rowOf = (fixture: NewsletterFixture, id: string) =>
  fixture.prisma.newsletterSignup.findUnique({ where: { id } })

/** The mail server: every message it accepted, and what it answers each one with. */
const mailServer = (answer: (email: Sent) => void | Promise<void> = () => undefined) => {
  const accepted: Sent[] = []
  const state = { asked: 0 }
  const deliver: SignupConfirmationDeliver = async (_sender, email) => {
    state.asked += 1
    await answer(email)
    accepted.push(email)
  }
  return { accepted, deliver, state }
}

const depsOf = (fixture: NewsletterFixture, server: ReturnType<typeof mailServer>) => ({
  deliver: server.deliver,
  encryptionSecret: NEWSLETTER_ENCRYPTION,
  origins: () => NEWSLETTER_ORIGINS,
  prisma: fixture.prisma,
  secret: NEWSLETTER_SECRET,
})

/** The database's clock, which is the one a queue job's due time is written on. */
const databaseNow = async (prisma: PrismaClient): Promise<string> => {
  const [row] = await prisma.$queryRaw<Array<{ now: Date }>>(Prisma.sql`SELECT now() AS now`)
  return (row?.now ?? new Date()).toISOString()
}

/** A job that fell due a second after now: one queued after everything this test has done so far. */
const dueAfterNow = async (prisma: PrismaClient): Promise<SignupConfirmationRun> =>
  ({ attempt: 1, enqueuedAt: new Date(new Date(await databaseNow(prisma)).getTime() + 1_000).toISOString() })

/** A promise and the hand that settles it. */
const gate = () => {
  let open = (): void => undefined
  const opened = new Promise<void>((resolve) => { open = resolve })
  return { open, opened }
}

/** A job's first try, due a moment ago. */
const firstTry = async (prisma: PrismaClient, attempt = 1): Promise<SignupConfirmationRun> => {
  const now = new Date(await databaseNow(prisma))
  return { attempt, enqueuedAt: new Date(now.getTime() - 1_000).toISOString() }
}

const smtpRefusal = (stage: SmtpStage, reply: string, kind: SmtpError['kind'] = 'transient'): SmtpError => {
  const code = Number(reply.slice(0, 3))
  return new SmtpError(`The mail server said no (${reply})`, code, kind, false, {
    enhanced: /^\d{3} ([245]\.\d+\.\d+)/.exec(reply)?.[1] ?? null, reply, stage,
  })
}

const retryOf = async (work: Promise<void>): Promise<QueueRetryAfterError> => {
  try {
    await work
  } catch (error) {
    if (error instanceof QueueRetryAfterError) return error
    throw error
  }
  throw new Error('The job was expected to ask the queue to try again.')
}

const confirmLinkOf = (email: Sent): string => {
  const link = /<a\s[^>]*href="([^"]+)"/.exec(email.html ?? '')?.[1]
  assert.ok(link, 'the email has a link')
  return link
}

runDatabaseTest('a pending signup gets one confirmation email through its form\'s mailbox, and only one', async () => {
  await withNewsletter(async (fixture) => {
    await fixture.prisma.newsletterSettings.create({ data: {
      organizationId: fixture.organizationId, postalAddress: '1 Roast Street\nBrno', teamId: fixture.teamId,
    } })
    const form = await formOf(fixture)
    const signup = await signupOf(fixture, form.id)
    const server = mailServer()
    const run = await firstTry(fixture.prisma)

    await sendNewsletterSignupConfirmation(depsOf(fixture, server), { count: 1, signupId: signup.id }, run)
    assert.equal(server.accepted.length, 1)
    const [email] = server.accepted
    assert.ok(email)
    assert.deepEqual(email.to, [signup.email])
    assert.equal(email.fromName, 'Monthly roast notes', 'from the product-owned form title')
    assert.equal(email.subject, 'Please confirm your subscription to Monthly roast notes')
    assert.equal(email.messageId, `signup-${signup.id}.1@acme.test`)
    assert.equal(email.listUnsubscribe, undefined, 'one transactional email, not a list\'s')
    assert.ok(!/<img\b/i.test(email.html ?? ''), 'no open pixel')
    assert.ok(email.text.includes('1 Roast Street\nBrno'), 'the team\'s postal address')
    assert.ok(email.text.includes('Monthly roast notes'), 'the form\'s title')

    const link = confirmLinkOf(email)
    const prefix = `${NEWSLETTER_ORIGINS.api}/api/newsletter/subscribe/confirm/`
    assert.ok(link.startsWith(prefix), link)
    assert.equal(verifyNewsletterSignupToken(link.slice(prefix.length), NEWSLETTER_SECRET), signup.id,
      'the link names this signup, signed')
    assert.ok(email.text.includes(link), 'and the text carries the same link')

    const after = await rowOf(fixture, signup.id)
    assert.equal(after?.state, 'pending', 'pending until the link is pressed')
    assert.ok(after?.confirmationSentAt, 'the email is stamped')
    assert.equal(after?.claimedAt, null, 'and the claim let go')

    // The queue never heard the job finish and runs it again: the email went already.
    await sendNewsletterSignupConfirmation(depsOf(fixture, server), { count: 1, signupId: signup.id }, run)
    assert.equal(server.accepted.length, 1, 'a lost acknowledgement sends nothing twice')
    assert.equal(server.state.asked, 1)
  })
})

runDatabaseTest('a signup that is no longer pending, or is gone, gets nothing', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const server = mailServer()
    for (const state of ['confirmed', 'added', 'blocked', 'expired']) {
      const signup = await signupOf(fixture, form.id, { state })
      await sendNewsletterSignupConfirmation(depsOf(fixture, server), { count: 1, signupId: signup.id },
        await firstTry(fixture.prisma))
      const after = await rowOf(fixture, signup.id)
      assert.deepEqual([after?.state, after?.confirmationSentAt, after?.claimedAt], [state, null, null], state)
    }
    await sendNewsletterSignupConfirmation(depsOf(fixture, server), { count: 1, signupId: randomUUID() },
      await firstTry(fixture.prisma))
    assert.equal(server.state.asked, 0, 'no mail server was asked')
  })
})

runDatabaseTest('a job behind a resend sends nothing; the resend\'s own job sends it', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const signup = await signupOf(fixture, form.id, { confirmationCount: 2 })
    const server = mailServer()

    await sendNewsletterSignupConfirmation(depsOf(fixture, server), { count: 1, signupId: signup.id },
      await firstTry(fixture.prisma))
    assert.equal(server.accepted.length, 0, 'the older twin of a resend')

    await sendNewsletterSignupConfirmation(depsOf(fixture, server), { count: 2, signupId: signup.id },
      await firstTry(fixture.prisma))
    assert.deepEqual(server.accepted.map((email) => email.messageId), [`signup-${signup.id}.2@acme.test`])

    // The team presses Resend after that email went: its job falls due later, and sends again.
    await fixture.prisma.newsletterSignup.update({ where: { id: signup.id }, data: { confirmationCount: 3 } })
    await sendNewsletterSignupConfirmation(depsOf(fixture, server), { count: 3, signupId: signup.id },
      await dueAfterNow(fixture.prisma))
    assert.equal(server.accepted.length, 2)
  })
})

runDatabaseTest('"not now", a dropped connection and a mailbox that needs a person are tried again, doubling, for a day', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const signup = await signupOf(fixture, form.id)
    const job = { count: 1, signupId: signup.id }
    const notNow = mailServer(() => { throw smtpRefusal('mail', '451 4.3.0 Try again later') })

    const first = await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, notNow), job,
      await firstTry(fixture.prisma, 1)))
    assert.equal(first.delayMs, 60_000, 'a minute after the first try')
    const fourth = await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, notNow), job,
      await firstTry(fixture.prisma, 4)))
    assert.equal(fourth.delayMs, 8 * 60_000, 'doubling')
    const tenth = await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, notNow), job,
      await firstTry(fixture.prisma, 10)))
    assert.equal(tenth.delayMs, 6 * 60 * 60_000, 'never more than six hours apart')
    let after = await rowOf(fixture, signup.id)
    assert.deepEqual([after?.state, after?.claimedAt, after?.confirmationSentAt], ['pending', null, null],
      'each try lets its claim go and stamps nothing')

    // A refusal of the body, even a permanent one, is about the mailbox or the moment, not the address.
    const bodyRefused = mailServer(() => { throw smtpRefusal('body', '554 5.7.1 Message rejected', 'protocol') })
    await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, bodyRefused), job, await firstTry(fixture.prisma)))
    const dropped = mailServer(() => { throw new MailDialError('No route to host') })
    await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, dropped), job, await firstTry(fixture.prisma)))

    // A day of waiting is spent: the signup is left pending, for a new submit or a resend.
    await sendNewsletterSignupConfirmation(depsOf(fixture, notNow), job, await firstTry(fixture.prisma, 13))
    after = await rowOf(fixture, signup.id)
    assert.deepEqual([after?.state, after?.claimedAt, after?.confirmationSentAt], ['pending', null, null])

    // A refused password marks the mailbox for reconnecting; from then on it is read again, never dialled.
    const passwordRefused = mailServer(() => { throw smtpRefusal('session', '535 5.7.8 Bad credentials', 'auth') })
    await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, passwordRefused), job,
      await firstTry(fixture.prisma)))
    const mailbox = await fixture.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: fixture.mailboxId } })
    assert.equal(mailbox.status, 'needs_reauthorization')
    const later = mailServer()
    const waiting = await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, later), job,
      await firstTry(fixture.prisma, 2)))
    assert.equal(waiting.reason, 'newsletter_signup_sender_unavailable')
    assert.equal(later.state.asked, 0, 'nothing signs in with a mailbox waiting for a person')

    const noSender = await formOf(fixture, { name: 'No mailbox', senderConnectionId: null })
    const orphan = await signupOf(fixture, noSender.id)
    await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, later), { count: 1, signupId: orphan.id },
      await firstTry(fixture.prisma)))
    assert.equal(later.state.asked, 0)
  })
})

runDatabaseTest('an address its own server refuses for good is not asked about again', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const signup = await signupOf(fixture, form.id)
    const gone = mailServer(() => { throw smtpRefusal('rcpt', '550 5.1.1 No such user', 'recipient') })
    await sendNewsletterSignupConfirmation(depsOf(fixture, gone), { count: 1, signupId: signup.id },
      await firstTry(fixture.prisma))
    const after = await rowOf(fixture, signup.id)
    assert.deepEqual([after?.state, after?.claimedAt, after?.confirmationSentAt], ['pending', null, null],
      'left to expire, unclaimed')
    assert.equal(gone.state.asked, 1)
  })
})

runDatabaseTest('two workers never send one signup\'s email at once; a claim left by a gone worker is taken over', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const signup = await signupOf(fixture, form.id, { confirmationCount: 2 })
    const reached = gate()
    const held = gate()
    const slow = mailServer(async () => {
      reached.open()
      await held.opened
    })
    const fast = mailServer()

    // The first job holds the row at the mail server while the second, a resend's, arrives.
    const first = sendNewsletterSignupConfirmation(depsOf(fixture, slow), { count: 2, signupId: signup.id },
      await firstTry(fixture.prisma))
    await reached.opened
    const blocked = await retryOf(sendNewsletterSignupConfirmation(depsOf(fixture, fast),
      { count: 2, signupId: signup.id }, await firstTry(fixture.prisma)))
    assert.equal(blocked.reason, 'newsletter_signup_claimed')
    assert.ok(blocked.delayMs > 0 && blocked.delayMs <= SIGNUP_CONFIRMATION_STALE_CLAIM_MS + 1_000,
      `it waits out the other claim (${blocked.delayMs} ms)`)
    assert.equal(fast.state.asked, 0, 'and asks no mail server meanwhile')
    held.open()
    await first
    assert.equal(slow.accepted.length, 1)

    // A worker that died holding the row: its claim passes the horizon and the next job sends.
    await fixture.prisma.newsletterSignup.update({ where: { id: signup.id }, data: { confirmationCount: 3 } })
    await fixture.prisma.$executeRaw(Prisma.sql`
      UPDATE newsletter_signups SET claimed_at = now() - interval '6 minutes' WHERE id = ${signup.id}::uuid
    `)
    await sendNewsletterSignupConfirmation(depsOf(fixture, fast), { count: 3, signupId: signup.id },
      await dueAfterNow(fixture.prisma))
    assert.equal(fast.accepted.length, 1)
    assert.equal((await rowOf(fixture, signup.id))?.claimedAt, null)
  })
})

/**
 * The sweep looks at every signup in the database. Its batches are bounded,
 * so a database that already holds other organisations' signups past their
 * time could leave this suite's rows for a later pass.
 */
const assertNoForeignSignupWork = async (prisma: PrismaClient, organizationId: string): Promise<void> => {
  const [row] = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT count(*)::bigint AS count FROM newsletter_signups
    WHERE organization_id <> ${organizationId}::uuid
      AND ((state = 'pending' AND updated_at < now() - (${NEWSLETTER_SIGNUP_LIMITS.confirmationDays} * interval '1 day'))
        OR (state = 'expired' AND updated_at < now() - interval '90 days'))
  `)
  if (Number(row?.count ?? 0) === 0) return
  throw new Error('This suite drives the signup sweep, which expires and deletes signups across the WHOLE database, '
    + 'and DATABASE_URL already holds signups of another organisation past their time. '
    + 'Point DATABASE_URL at a dedicated, freshly migrated test database.')
}

runDatabaseTest('the sweep expires pending signups nobody touched for thirty days, and forgets expired ones after ninety', async () => {
  await withNewsletter(async (fixture) => {
    await assertNoForeignNewsletterWork(fixture.prisma, fixture.organizationId)
    await assertNoForeignSignupWork(fixture.prisma, fixture.organizationId)
    const form = await formOf(fixture)
    const aged = async (
      overrides: Partial<Prisma.NewsletterSignupUncheckedCreateInput>,
      createdDaysAgo: number,
      updatedDaysAgo: number,
    ): Promise<string> => {
      const { id } = await signupOf(fixture, form.id, overrides)
      await fixture.prisma.$executeRaw(Prisma.sql`
        UPDATE newsletter_signups
        SET created_at = now() - (${createdDaysAgo} * interval '1 day'),
          updated_at = now() - (${updatedDaysAgo} * interval '1 day')
        WHERE id = ${id}::uuid
      `)
      return id
    }
    const days = NEWSLETTER_SIGNUP_LIMITS.confirmationDays
    const forgotten = await aged({}, days + 1, days + 1)
    const resubmitted = await aged({}, days + 10, 2)
    const recent = await aged({}, days - 1, days - 1)
    const sending = await aged({ claimedAt: new Date() }, days + 1, days + 1)
    const longExpired = await aged({ state: 'expired' }, 91, 91)
    const lately = await aged({ state: 'expired' }, 100, 60)
    const confirmed = await aged({ state: 'confirmed' }, 200, 200)
    const before = await rowOf(fixture, forgotten)

    await sweepNewsletterCampaigns({ prisma: fixture.prisma })

    const stateOf = async (id: string) => (await rowOf(fixture, id))?.state ?? 'deleted'
    assert.deepEqual(
      await Promise.all([forgotten, resubmitted, recent, sending, longExpired, lately, confirmed].map(stateOf)),
      ['expired', 'pending', 'pending', 'pending', 'deleted', 'expired', 'confirmed'],
    )
    const after = await rowOf(fixture, forgotten)
    assert.equal(after?.updatedAt.getTime(), before?.updatedAt.getTime(), 'the sweep\'s own write is not activity')
    assert.equal(after?.claimedAt, null)
  })
})

runDatabaseTest('the sweep clears where a signup came from after a year and leaves the signup as it was', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formOf(fixture)
    const old = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000)
    const location = { city: 'Brno', country: 'CZ', region: 'South Moravian' }
    const yearOld = await signupOf(fixture, form.id, { createdAt: old(366), location, state: 'added', updatedAt: old(300) })
    const kept = await signupOf(fixture, form.id, { createdAt: old(364), location, state: 'added' })
    await Promise.all([forgetNewsletterSignupLocations(fixture.prisma), forgetNewsletterSignupLocations(fixture.prisma)])
    const cleared = await rowOf(fixture, yearOld.id)
    assert.equal(cleared?.location, null)
    assert.equal(cleared?.state, 'added')
    assert.equal(cleared?.updatedAt.getTime(), yearOld.updatedAt.getTime(), 'the sweep is not activity')
    assert.deepEqual((await rowOf(fixture, kept.id))?.location, location)

    // An IP address goes much sooner, and only that.
    const ipAddress = '192.0.2.1'
    const month = await signupOf(fixture, form.id, { createdAt: old(31), ipAddress, location, state: 'added' })
    const fresh = await signupOf(fixture, form.id, { createdAt: old(29), ipAddress, state: 'added' })
    await forgetPublicFormIpAddresses(fixture.prisma)
    assert.equal((await rowOf(fixture, month.id))?.ipAddress, null)
    assert.deepEqual((await rowOf(fixture, month.id))?.location, location)
    assert.equal((await rowOf(fixture, fresh.id))?.ipAddress, ipAddress)
  })
})
