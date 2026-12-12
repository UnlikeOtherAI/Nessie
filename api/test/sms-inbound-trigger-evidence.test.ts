import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { allocateSmsNumber, processSmsReceipt } from '@nessie/team-admin'
import { personalAssistantHomeKey } from '@nessie/schemas'
import { planProducerCase } from '../../worker/test-harness/producer-observation.js'
import { withSmsNumber } from '../../packages/team-admin/test/sms-domain-support.js'
import { queueClientsReplyRun } from '../../worker/src/control/clients-reply-run.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { CommsSmsRuntime } from '../src/routes/comms/sms-runtime.js'
import { registerCommsSmsWebhookRoutes } from '../src/routes/comms-sms-webhooks.js'

for (const ownerSubject of [null, 'synthetic-owner']) {
  const entry = ownerSubject ? '12.06' : '12.02'
  test(`${entry} a signed inbound SMS retains its sender decision on replay`, { skip: !process.env.DATABASE_URL },
    async t => withSmsNumber(async f => {
      const team = f.teams[0]!
      const teamId = team.id
      await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0, teamId,
        name: 'Messages', description: '' })
      const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
      await f.prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { personalOwnerSub: ownerSubject, startedAt: new Date(Date.now() - 60000) } })
      await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { routingReady: true, status: 'active' } })
      await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
      const owner = ownerSubject ? await f.prisma.user.create({ data: { uoaSub: ownerSubject } }) : null
      const assistant = owner && await f.prisma.agent.create({ data: { organizationId: f.organizationId,
        teamId, projectId: team.projectId, name: 'Assistant', agentKind: 'personal_assistant',
        systemManaged: true, surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
      const home = owner && assistant && await f.prisma.channel.create({ data: { organizationId: f.organizationId,
        teamId, projectId: team.projectId, label: 'Assistant', type: 'dm', visibility: 'private',
        dmKey: personalAssistantHomeKey({ organizationId: f.organizationId, teamId, userId: owner.id }),
        systemChannelType: 'personal_assistant', members: { create: { userId: owner.id } },
        agentBindings: { create: { agentId: assistant.id } } } })
      const app = Fastify()
      let admitted = true
      let verdicts = 0
      const from = '+447700900456'
      const providerDate = new Date().toISOString()
      f.deps.provider.fetchImpl = async url => {
        const sid = String(url).match(/(SM[a-f0-9]{32})\.json/)?.[1]
        assert.ok(sid)
        return Response.json({ sid, direction: 'inbound', account_sid: f.number.accountSid,
          from, to: f.number.number, date_created: providerDate, status: 'received', error_code: null })
      }
      registerCommsSmsWebhookRoutes(app, { prisma: f.prisma } as RouteDeps, f.deps as CommsSmsRuntime, {
        smsAdmission: async input => {
          verdicts++
          assert.equal(input.ownerSubject, ownerSubject)
          assert.equal(input.teamId, teamId)
          return admitted ? { status: 'admitted', authentication: 'none', eligibility: 'verified_team_number',
            subject: ownerSubject ?? 'synthetic-teammate', tokenVersion: 1, ownerActive: true,
            organisationId: input.organizationId, teamId, accountSid: input.accountSid, messageSid: input.messageSid,
            issuedAt: providerDate, expiresAt: new Date(Date.now() + 60000).toISOString() }
            : { authentication: 'none', status: 'no_match' }
        },
      })
      try {
        const mode = ownerSubject ? 'private-owner' : 'customer-service-agent'
        const observe = planProducerCase([entry, 'http-webhook', mode,
          'invoke-entry', 'admission', ownerSubject ? 'owner-phone' : 'customer-phone'], {
          actor: ownerSubject ?? 'synthetic-teammate', agent: assistant?.id ?? 'no-responder-configured',
          team: teamId, resource: allocation.id, fixtureRevision: allocation.id },
        { allow: 'synthetic verified sender', deny: 'synthetic no_match sender',
          partial: 'The provider submits a signed receipt. Worker evidence stops at reply intake.' })
        for (const allow of [true, false]) {
          admitted = allow
          const fields: Record<string, string> = { AccountSid: f.number.accountSid,
            MessageSid: 'SM' + randomUUID().replaceAll('-', ''), From: from, To: f.number.number,
            Body: randomUUID(), NumMedia: '0' }
          const suffix = '?allocation=' + allocation.id
          const url = f.deps.publicInboundUrl + suffix
          const material = Object.keys(fields).sort().reduce((s, k) => s + k + fields[k], url)
          const signature = createHmac('sha1', f.deps.provider.config.webhookAuthToken)
            .update(material).digest('base64')
          const post = () => app.inject({ method: 'POST', url: '/api/comms/webhooks/sms/inbound' + suffix,
            headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
            payload: new URLSearchParams(fields).toString() })
          const response = await post()
          assert.equal(response.statusCode, 200, response.body)
          const originalVerdicts = verdicts
          admitted = !allow
          assert.equal((await post()).statusCode, 200)
          assert.equal(verdicts, originalVerdicts)
          const where = { accountSid: fields.AccountSid!, messageSid: fields.MessageSid!, kind: 'inbound' }
          const receipt = await f.prisma.smsReceipt.findFirstOrThrow({ where })
          assert.equal(await f.prisma.smsReceipt.count({ where }), 1)
          assert.equal(receipt.senderAdmissionStatus, allow ? 'admitted' : 'denied')
          assert.equal(receipt.senderAccessScope, allow ? ownerSubject ? 'personal_owner' : 'team_member' : null)
          const arm = allow ? 'allow' : 'deny'
          observe(arm, 'api', { status: response.statusCode, sender: receipt.senderAdmissionStatus },
            { receipt: receipt.id, scope: receipt.senderAccessScope, response: response.body })
          let eligible = 0
          await processSmsReceipt(f.prisma, { receiptId: receipt.id, onEligibleInbound: async (tx, arrival) => {
            eligible++
            await queueClientsReplyRun(tx, arrival)
          } })
          assert.equal(eligible, allow && !ownerSubject ? 1 : 0)
          const privateJob = await f.prisma.queueJob.findUnique({
            where: { idempotencyKey: 'personal-sms:' + receipt.id },
          })
          assert.equal(privateJob?.topic ?? null, !allow || ownerSubject ? 'personal.sms.reply' : null)
          const runs = await f.prisma.run.count({ where: { agent: { organizationId: f.organizationId } } })
          assert.equal(runs, 0)
          observe(arm, 'agent', { eligibleCustomerReply: eligible },
            { receipt: receipt.id, privateJob: privateJob?.id ?? null, runs })
          t.diagnostic(JSON.stringify({ entry, receipt: receipt.id, allow, eligible,
            privateJob: privateJob?.id, runs }))
        }
      } finally {
        await app.close()
        if (home) await f.prisma.channel.delete({ where: { id: home.id } })
        if (assistant) await f.prisma.agent.delete({ where: { id: assistant.id } })
        if (owner) await f.prisma.user.delete({ where: { id: owner.id } })
      }
    }))
}
