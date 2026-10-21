import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ContactFormsResponseSchema,
  NewsletterSignupFormsResponseSchema,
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
  const teams = TeamDirectoryRecordSchema.array().parse(await invokeGet(comms.respond, '/api/teams'))
  assert.equal(teams.find((team) => team.id === comms.ids.team)?.name, 'Support')

  assert.deepEqual(ContactFormsResponseSchema.parse(
    await invokeGet(comms.respond, '/api/comms/contact-forms')),
    { forms: [] },
  )
  assert.deepEqual(NewsletterSignupFormsResponseSchema.parse(
    await invokeGet(comms.respond, '/api/comms/newsletter/forms')),
    { forms: [] },
  )

  const mail = createMailFixtures()
  assert.deepEqual(SiteAgentPilotSchema.parse(await invokeGet(mail.respond, '/api/site-agent/pilot')),
    { enabled: false, canTeach: false })

  await assert.rejects(invokeGet(comms.respond, '/api/comms/unlisted-route'), /Unhandled Comms fixture/)
})
