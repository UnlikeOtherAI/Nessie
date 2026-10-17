import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import {
  CONTACT_FORM_SUBMITTED_TOPIC,
  NEWSLETTER_CONSENT_WRITE_TOPIC,
  NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
} from '@nessie/schemas'

import { reviveStrandedPublicIntake } from '../../src/control/newsletter/intake-recovery.js'
import { withNewsletter } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('the sweep restores dead public form work once and leaves settled submissions alone', async () => {
  await withNewsletter(async (fixture) => {
    const { prisma } = fixture
    const form = await prisma.newsletterSignupForm.create({ data: {
      fields: [{ help: '', kind: 'email', label: 'Email', options: [], propertyKey: 'emails', required: true,
        tag: 'EMAIL' }],
      listId: fixture.listId, name: 'News', organizationId: fixture.organizationId,
      senderConnectionId: fixture.mailboxId, teamId: fixture.teamId, title: 'News',
    } })
    const email = `intake-${randomUUID()}@example.test`
    const signup = await prisma.newsletterSignup.create({ data: {
      confirmationCount: 1, email, formId: form.id, organizationId: fixture.organizationId,
      teamId: fixture.teamId, values: { EMAIL: email },
    } })
    const contactForm = await prisma.contactForm.create({ data: {
      fields: [{ help: '', kind: 'email', label: 'Email', options: [], propertyKey: 'emails', required: true,
        tag: 'EMAIL' }],
      listId: fixture.listId, name: 'Contact', organizationId: fixture.organizationId,
      teamId: fixture.teamId, title: 'Contact',
    } })
    const submission = await prisma.contactFormSubmission.create({ data: {
      email, formId: contactForm.id, organizationId: fixture.organizationId, teamId: fixture.teamId,
      values: { EMAIL: email },
    } })
    const jobs = [
      { topic: NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC, payload: { count: 1, signupId: signup.id } },
      { topic: NEWSLETTER_CONSENT_WRITE_TOPIC, payload: {
        at: new Date().toISOString(), email, formId: form.id, signupId: signup.id,
        source: 'signup_form', state: 'not_confirmed', teamId: fixture.teamId,
      } },
      { topic: CONTACT_FORM_SUBMITTED_TOPIC, payload: { submissionId: submission.id, teamId: fixture.teamId } },
    ]
    try {
      await prisma.queueJob.createMany({ data: jobs.map((job) => ({
        ...job, idempotencyKey: `intake-recovery-test:${signup.id}:${job.topic}`, status: 'dead',
      })) })
      await Promise.all([reviveStrandedPublicIntake(prisma), reviveStrandedPublicIntake(prisma)])
      const replacements = await prisma.queueJob.findMany({
        where: { idempotencyKey: { contains: ':recover:' }, topic: { in: jobs.map((job) => job.topic) } },
      })
      assert.equal(replacements.filter((job) => JSON.stringify(job.payload).includes(signup.id)
        || JSON.stringify(job.payload).includes(submission.id)).length, 3)
      assert.ok(replacements.every((job) => job.maxAttempts === 20))

      await prisma.newsletterSignup.update({ where: { id: signup.id }, data: { state: 'blocked' } })
      await prisma.contactFormSubmission.update({
        where: { id: submission.id }, data: { notifiedAt: new Date(), recordSettledAt: new Date() },
      })
      await prisma.$executeRaw(Prisma.sql`
        UPDATE queue_jobs SET status = 'dead'
        WHERE payload->>'signupId' = ${signup.id} OR payload->>'submissionId' = ${submission.id}
      `)
      await reviveStrandedPublicIntake(prisma)
      const afterRows = await prisma.queueJob.findMany({
        where: { idempotencyKey: { contains: ':recover:' }, topic: { in: jobs.map((job) => job.topic) } },
      })
      assert.equal(afterRows.filter((job) => JSON.stringify(job.payload).includes(signup.id)
        || JSON.stringify(job.payload).includes(submission.id)).length, 3)
    } finally {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs
        WHERE payload->>'signupId' = ${signup.id} OR payload->>'submissionId' = ${submission.id}
      `)
    }
  })
})
