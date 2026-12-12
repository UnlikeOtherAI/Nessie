import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ContactFormsResponseSchema,
  MailboxSignatureSettingsSchema,
  NewsletterSignupFormsResponseSchema,
  SignatureOverviewSchema,
  SignatureValuesSchema,
  SiteAgentPilotSchema,
  TeamDirectoryRecordSchema,
} from '@nessie/schemas'

const { createCommsFixtures } = await import('../e2e/comms/fixtures.mjs')
const { createMailFixtures } = await import('../e2e/connected-mail/fixtures.mjs')

const invokeGet = async (respond: (route: unknown, request: unknown) => Promise<unknown>, pathname: string) => {
  let fulfilled: { body?: string; status?: number } | undefined
  await respond({ fulfill: async (response: { body?: string; status?: number }) => { fulfilled = response } }, {
    url: () => `http://localhost${pathname}`,
    method: () => 'GET',
    postData: () => null,
  })
  assert.ok(fulfilled?.body, `fixture did not fulfill GET ${pathname}`)
  assert.equal(fulfilled.status, 200)
  return JSON.parse(fulfilled.body).data as unknown
}

test('Comms fixture reads satisfy the public team, website-form, and disabled-pilot contracts', async () => {
  const comms = createCommsFixtures()
  const teams = TeamDirectoryRecordSchema.array().parse(await invokeGet(comms.respond, '/api/v1/identity/teams'))
  assert.equal(teams.find((team) => team.id === comms.ids.team)?.name, 'Support')

  assert.deepEqual(ContactFormsResponseSchema.parse(
    await invokeGet(comms.respond, '/api/v1/comms/contact-forms')),
    { forms: [] },
  )
  assert.deepEqual(NewsletterSignupFormsResponseSchema.parse(
    await invokeGet(comms.respond, '/api/v1/comms/newsletter/forms')),
    { forms: [] },
  )

  const mail = createMailFixtures()
  assert.deepEqual(SiteAgentPilotSchema.parse(await invokeGet(mail.respond, '/api/site-agent/pilot')),
    { enabled: false, canTeach: false })
  // A company signature the email composer draws: on for the team mailbox, off for the others.
  const signature = SignatureOverviewSchema.parse(await invokeGet(mail.respond, '/api/v1/comms/email-signature'))
  assert.equal(signature.template.bodyMarkdown, '**{FULL_NAME}**\n{POSITION}\n{EMAIL}')
  assert.deepEqual(signature.fields.map((field) => field.key), ['POSITION'])
  assert.equal(signature.canManage, false)
  for (const accountId of ['comms%3Agmail-1', 'mailbox%3Amailbox-1', 'mailbox%3Amailbox-2']) {
    assert.deepEqual(MailboxSignatureSettingsSchema.parse(
      await invokeGet(mail.respond, `/api/v1/identity/accounts/${accountId}/signature`)),
    { enabled: accountId === 'mailbox%3Amailbox-1', agentIdentity: 'agent', contactUserId: null,
      agentSubtitle: null })
  }
  const values = SignatureValuesSchema.parse(
    await invokeGet(mail.respond, `/api/v1/comms/email-signature/values/${comms.ids.user}`))
  assert.deepEqual(values.values, { POSITION: 'Operations lead' })
  assert.deepEqual(MailboxSignatureSettingsSchema.parse(
    await invokeGet(comms.respond, `/api/v1/identity/accounts/mailbox%3A${comms.ids.endpoint}/signature`)).enabled, true)

  await assert.rejects(invokeGet(comms.respond, '/api/v1/comms/unlisted-route'), /Unhandled Comms fixture/)
})
