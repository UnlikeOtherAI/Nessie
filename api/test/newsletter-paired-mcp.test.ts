import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import { NEWSLETTER_PUBLIC_PATHS } from '@nessie/schemas'
import type { AgentAccessScope } from '@prisma/client'

import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { createNewsletterRouteContext } from '../src/routes/comms/newsletter-context.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerSavedReplyImportRoute } from '../src/routes/comms/saved-reply-import.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import { registerKnowledgePageReadRoutes } from '../src/routes/knowledge-page-reads.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import {
  runKnowledgeInferenceRequestContext, withKnowledgeInferenceActorContext,
} from '../src/services/knowledge-inference-origin.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { withSmtp } from '../../worker/test/db/clients-email-smtp-fixture.js'
import { sendNewsletterBatch } from '../../worker/src/control/newsletter/send-batch.js'
import { API_ORIGIN, AUTH_SECRET, newsletterWorld, picturesFolder, PNG, ROOT, type NewsletterWorld } from './newsletter-fixture.js'
import { actorFor } from './comms-contacts-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const connect = async (f: NewsletterWorld) => {
  const { app, deps, options, prisma, seed } = f
  app.addHook('onRequest', (_request, _reply, done) => runKnowledgeInferenceRequestContext(done))
  app.addHook('preHandler', async (request, reply) => {
    if (!request.routeOptions.config.agentCredential) return
    const token = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
    const verified = await verifyAgentAccessCredential(prisma, token)
    if (!verified.ok) return reply.code(401).send({ code: verified.code })
    request.actorContext = verified.actorContext
    request.agentCredential = verified.credential
  })
  const runtime = createMcpClientsRuntime(deps, { meta: null, sms: null, stages: commsStagesReaderFor(deps) })
  const routeContext = createNewsletterRouteContext(deps, options)
  runtime.newsletter = { ...routeContext, secretStore: deps.mcpSecretStore }
  registerMcpEndpointRoutes(app, deps, undefined, runtime)
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const issue = async (scopes: AgentAccessScope[], userId = seed.manager.id, teamId = seed.teamA) => {
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
    await prisma.projectMember.createMany({ data: [{ projectId: team.projectId, userId }], skipDuplicates: true })
    return mintAgentAccessCredential(prisma, { organizationId: seed.organizationId, userId, teamId,
      projectId: team.projectId, label: 'Newsletter TCP fixture', scopes })
  }
  const [full, limited, foreign] = await Promise.all([
    issue(['clients_read', 'clients_write', 'clients_send', 'documents_write']),
    issue(['boards_read']),
    issue(['clients_read', 'clients_write', 'clients_send'], seed.outsider.id, seed.teamB),
  ])
  const requestTool = async (tool: string, args: Record<string, unknown>, credential: typeof full) => {
    const response = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${credential.token}`, accept: 'application/json, text/event-stream',
        'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18', connection: 'close',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: tool, arguments: args } }),
      signal: AbortSignal.timeout(15_000),
    })
    const raw = await response.text()
    assert.equal(response.status, 200, raw)
    const data = raw.split('\n').find((line) => line.startsWith('data: '))
    assert.ok(data, raw)
    const result = JSON.parse(data.slice(6)).result
    assert.ok(result?.content?.[0]?.text, raw)
    const payload = JSON.parse(result.content[0].text)
    if (credential === limited || credential === foreign) assert.equal(result.isError, true, raw)
    return payload
  }
  const checked = new Set<string>()
  const callTool = async (tool: string, args: Record<string, unknown> = {}) => {
    if (!checked.has(tool)) {
      const refused = await requestTool(tool, args, limited)
      assert.match(refused.scope ?? '', /^(clients_(read|write|send)|documents_write)$/, JSON.stringify(refused))
      checked.add(tool)
    }
    return requestTool(tool, args, full)
  }
  return {
    callTool,
    call: (tool: string, args?: Record<string, unknown>) => callTool(`nessie_newsletter_${tool}`, args),
    acrossTeam: (tool: string, args: Record<string, unknown>) =>
      requestTool(`nessie_newsletter_${tool}`, args, foreign),
  }
}

dbTest('paired uploads and saved reply imports use the real Documents and Clients writers over HTTP', async (t) => {
  const f = await newsletterWorld(t)
  const knowledge = createKnowledgeAccess(f.deps)
  registerSavedReplyImportRoute(f.app, f.deps, knowledge)
  registerKnowledgePageReadRoutes(f.app, f.deps, knowledge)
  const { call, callTool } = await connect(f)
  await seedDefaultPolicies(f.prisma, f.seed.organizationId, f.seed.manager.id)
  const { folder, project, space } = await picturesFolder(f)
  await f.prisma.projectMember.createMany({ data: [{ projectId: project.id, userId: f.seed.manager.id }],
    skipDuplicates: true })
  const settings = await call('settings_update', {
    patch: { picturesFolder: { pageId: folder.id, spaceId: space.id } },
  })
  assert.equal(settings.picturesFolder.pageId, folder.id)
  const upload = { spaceId: space.id, parentPageId: folder.id, filename: 'newsletter-fixture.png',
    mime: 'image/png', contentBase64: PNG.toString('base64') }
  const picture = await callTool('nessie_doc_file_create', upload)
  assert.equal(picture.parentPageId, folder.id, JSON.stringify(picture))
  assert.equal((await callTool('nessie_doc_file_create', { ...upload, spaceId: randomUUID() })).code,
    'KNOWLEDGE_SPACE_NOT_FOUND')
  const pictures = await call('pictures_list')
  assert.ok(pictures.pictures.some((entry: { id: string }) => entry.id === picture.pageId), JSON.stringify(pictures))
  const file = await f.get(`/api/knowledge-base/pages/${picture.pageId}`)
  assert.equal(file.statusCode, 200, file.body)
  assert.equal(file.json().data.latestVersion.attachmentId, picture.attachmentId)

  const tool = 'nessie_clients_saved_reply_import'
  const row = { sourceId: 'fixture-reply', title: 'Fixture reply', body: 'Original reply.', topic: 'support' }
  const input = { spaceId: space.id, exportJson: JSON.stringify([row]) }
  const firstImports = await Promise.all([callTool(tool, input), callTool(tool, input)])
  assert.ok(firstImports.some(result => result.created === 1), JSON.stringify(firstImports))
  assert.ok(firstImports.some(result => result.unchanged === 1), JSON.stringify(firstImports))
  const readback = `/api/knowledge-base/spaces/${space.id}/saved-reply-import`
  const replay = await f.send('POST', readback, { exportJson: input.exportJson })
  assert.equal(replay.statusCode, 200, replay.body)
  assert.deepEqual(replay.json().data, { created: 0, updated: 0, unchanged: 1 })
  const updated = { ...row, body: 'Updated reply.' }
  assert.deepEqual(await callTool(tool, { ...input, exportJson: JSON.stringify([updated]) }),
    { created: 0, updated: 1, unchanged: 0 })
  const page = await f.prisma.knowledgePage.findFirstOrThrow({
    where: { spaceId: space.id, title: row.title }, include: { versions: { orderBy: { versionNumber: 'desc' } } },
  })
  assert.equal(page.status, 'draft')
  assert.equal(page.publishedVersionId, null)
  assert.equal(page.versions[0]?.body, updated.body)
  await withKnowledgeInferenceActorContext(actorFor(f.seed.organizationId, f.seed.manager.id), () =>
    knowledge.provider.updatePage(page.id, { organizationId: f.seed.organizationId,
      authorId: f.seed.manager.id, authorType: 'user', body: 'Local editorial correction.' }))
  assert.equal((await callTool(tool, input)).code, 'SAVED_REPLY_IMPORT_CONFLICT')
  assert.equal((await callTool(tool, { ...input, exportJson: JSON.stringify([row, row]) })).code,
    'INVALID_SAVED_REPLY_EXPORT')
})

dbTest('paired newsletter tools share the route’s audience, mailbox, content revision and team boundaries', async (t) => {
  const f = await newsletterWorld(t)
  const { call, acrossTeam } = await connect(f)
  f.person('r1', 'One')
  f.person('r2', 'Two')
  const list = await f.list('Subscribers', ['r1', 'r2'])
  const sender = await f.mailbox('News')
  const encryptionSecret = { activeVersion: 'fixture', keys: { fixture: 'newsletter-paired-fixture-root' } }
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { smtpPort: 465, smtpSecurity: 'tls', credential: { create: {
    keyVersion: 'fixture', secretCiphertext: sealSecret(encryptionSecret, 'fixture-password',
      AT_REST_SECRET_PURPOSE.mailboxCredential),
  } } } })
  const agent = await f.agent('Follow up')
  const { file, folder, picture, project, space } = await picturesFolder(f)
  await seedDefaultPolicies(f.prisma, f.seed.organizationId, f.seed.manager.id)
  await f.prisma.projectMember.create({ data: { projectId: project.id, userId: f.seed.manager.id } })
  const restricted = await file('Private source.png', 'image/png', PNG)
  await f.prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: f.seed.organizationId, versionId: restricted.versionId, scopeType: 'channel', scopeId: randomUUID(),
  } })

  const created = await call('campaign_create', { name: 'Fixture edition', listId: list.id })
  assert.ok(created.id, JSON.stringify(created))
  assert.ok((await call('campaign_list')).campaigns.some((item: { id: string }) => item.id === created.id))
  const campaignId = created.id
  const id = { campaignId }
  assert.equal((await acrossTeam('campaign_get', id)).code, 'NEWSLETTER_CAMPAIGN_NOT_FOUND')
  const read = async (path: string) => {
    const response = await f.get(`${ROOT}${path}`)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data
  }
  const settings = await call('settings_update', { patch: { defaultAgentId: agent.id, postalAddress: '1 Main Street',
    picturesFolder: { pageId: folder.id, spaceId: space.id }, challenge: { provider: 'turnstile', siteKey: 'example' } } })
  assert.equal(new URL(settings.challengeSettingsUrl).searchParams.get('tab'), 'settings')
  assert.deepEqual((await read('/settings')).challenge,
    { provider: 'turnstile', siteKey: 'example', secretSet: false })
  assert.equal((await call('settings_get')).followUp.defaultAgentId, agent.id)
  assert.equal((await call('list_agent_set', { listId: list.id, agentId: agent.id })).followUp.byList[list.id], agent.id)
  assert.ok((await call('agents_list')).agents.some((entry: { id: string }) => entry.id === agent.id))
  assert.ok((await call('senders_list')).senders.some((entry: { connectionId: string }) => entry.connectionId === sender.id))
  const pictures = await call('pictures_list')
  assert.deepEqual(pictures.pictures, [{ id: picture.pageId, name: 'cup.png' }], JSON.stringify(pictures))

  const blocks = [{ type: 'Text', text: 'Local **newsletter** test.' },
    { type: 'Section', blocks: [{ type: 'Columns', left: [{ type: 'Picture', pictureId: picture.pageId, alt: 'Cup' }] }] }]
  const write = { ...id, baseRevision: created.contentRevision, blocks }
  const written = await call('content_set', write)
  assert.equal(written.contentRevision, created.contentRevision + 1, JSON.stringify(written))
  const stale = await call('content_set', write)
  assert.equal(stale.code, 'NEWSLETTER_CONTENT_CONFLICT')
  assert.equal(stale.details.contentRevision, written.contentRevision)
  const badPicture = await call('content_set', { ...write, baseRevision: written.contentRevision,
    blocks: [{ type: 'Picture', pictureId: randomUUID() }] })
  assert.equal(badPicture.code, 'VALIDATION_ERROR')
  const patched = await call('campaign_update', { ...id, agentId: agent.id,
    senderConnectionId: sender.id, subject: 'Fixture edition', fromName: 'Test sender', previewText: 'Preview copy' })
  assert.equal(patched.agentId, agent.id, JSON.stringify(patched))
  const view = await call('campaign_get', id)
  assert.equal(view.designer.blocks[0].text, 'Local **newsletter** test.')
  assert.deepEqual(view.content, (await read(`/campaigns/${campaignId}`)).content)
  const duplicate = await call('campaign_duplicate', { ...id, name: 'Fixture copy' })
  assert.equal(duplicate.status, 'draft')
  assert.notEqual(duplicate.id, campaignId)
  assert.equal(duplicate.name, 'Fixture copy')
  for (const field of ['content', 'subject', 'previewText', 'fromName', 'listId', 'senderConnectionId']) {
    assert.deepEqual(duplicate[field], view[field], field)
  }
  assert.deepEqual(duplicate, await read(`/campaigns/${duplicate.id}`))
  assert.equal((await acrossTeam('campaign_duplicate', { ...id, name: 'Foreign copy' })).code,
    'NEWSLETTER_CAMPAIGN_NOT_FOUND')

  await withSmtp(async (send, messages) => {
    f.world.deliver = async (_, mail) => send({
      address: sender.address, username: 'news', password: 'fixture',
      smtp: { host: 'smtp.example.test', port: 465, security: 'tls' },
      imap: { host: 'imap.example.test', port: 993, security: 'tls' },
    }, mail)
    const sentTo = await call('campaign_test_send', { ...id, language: 'en-GB' })
    const ownEmail = f.seed.manager.email?.toLowerCase()
    assert.ok(ownEmail)
    assert.equal(sentTo.sentTo, ownEmail, JSON.stringify(sentTo))
    assert.equal(messages.length, 1)
    assert.ok(messages[0]?.split('\r\n').some(line => line.startsWith('To:') && line.includes(ownEmail)))
  })
  const language = { language: 'en-GB' }
  const audience = async (id: { campaignId: string }) => {
    const progress = await call('campaign_audience_resolve', id)
    assert.equal(progress.state, 'ready', JSON.stringify(progress))
    return progress.recipients
  }
  assert.equal((await call('campaign_send', { ...id, ...language })).code, 'NEWSLETTER_AUDIENCE_NOT_READY')
  assert.equal(await audience(id), 2)
  const scheduled = await call('campaign_schedule', { ...id, ...language,
    at: new Date(Date.now() + 3_600_000).toISOString() })
  assert.equal(scheduled.status, 'scheduled', JSON.stringify(scheduled))
  assert.equal((await read(`/campaigns/${campaignId}`)).status, 'scheduled')
  assert.equal((await call('campaign_unschedule', id)).status, 'draft')
  assert.equal(await audience(id), 2)
  const sent = await call('campaign_send', { ...id, ...language })
  assert.equal(sent.status, 'sending', JSON.stringify(sent))
  await f.prisma.newsletterCampaign.update({ where: { id: campaignId }, data: { authorizationPause: 'required' } })
  const held = await call('campaign_send_authorization_get', id)
  assert.equal(held.status, 'required')
  const resume = { ...id, expectedEpochId: held.epochId, contentRevision: held.contentRevision,
    senderConnectionId: sender.id, senderAddress: sender.address }
  assert.equal((await call('campaign_resume', { ...resume, contentRevision: held.contentRevision + 1 })).code,
    'NEWSLETTER_CONTENT_CONFLICT')
  assert.equal((await call('campaign_resume', resume)).complete, true)
  assert.equal((await read(`/campaigns/${campaignId}/send-authorization`)).status, 'active')

  const deliver = async (id: string, expected: string[]) => withSmtp(async (send, messages) => {
    const current = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })
    await sendNewsletterBatch({
      prisma: f.prisma, encryptionSecret, humanAuthorityAdmission: f.deps.humanAuthority, secret: AUTH_SECRET,
      origins: () => ({ admin: 'https://app.example.test', api: API_ORIGIN }),
      openSession: async (endpoints) => ({
        close: () => undefined,
        deliver: async (mail) => { await send(endpoints, mail); return { outcome: 'accepted' as const } },
      }),
    }, { campaignId: id, ...(current.currentSendAuthorityId ? { authorityEpochId: current.currentSendAuthorityId } : {}) },
    { signal: AbortSignal.timeout(10_000) })
    assert.deepEqual(messages.map(message => /^To: .*?([a-z0-9]+@example\.test)/im.exec(message)?.[1]).sort(),
      expected.sort())
    assert.equal((await read(`/campaigns/${id}`)).status, 'sent')
  })
  await deliver(campaignId, ['r1@example.test', 'r2@example.test'])
  const firstRecipient = await f.prisma.newsletterRecipient.findFirstOrThrow({
    where: { campaignId, providerRecordId: 'r1' }, select: { id: true },
  })
  const opened = await f.get(NEWSLETTER_PUBLIC_PATHS.open(f.token(firstRecipient.id)))
  assert.equal(opened.headers['content-type'], 'image/gif')
  const report = await call('report_read', id)
  assert.equal((await call('recipients_list', id)).rows.length, 2)
  assert.equal(report.resendAudience.unopened, 1)
  const resend = await call('campaign_resend', { ...id, subject: 'Try again', newPeople: false, unopened: true })
  assert.equal(resend.status, 'draft', JSON.stringify(resend))
  assert.equal(await audience({ campaignId: resend.id }), 1)
  const sentAgain = await call('campaign_send', { campaignId: resend.id, ...language })
  assert.equal(sentAgain.status, 'sending', JSON.stringify(sentAgain))
  await deliver(resend.id, ['r2@example.test'])

  const template = await call('template_save', { name: 'Reusable fixture', content: view.content })
  assert.ok((await call('templates_list')).templates.some((entry: { id: string }) => entry.id === template.id))
  assert.equal((await call('template_delete', { templateId: template.id })).deleted, true)
  assert.deepEqual((await read('/templates')).templates, [])
  const spare = await call('campaign_create', { name: 'Discarded draft' })
  assert.equal((await call('campaign_delete', { campaignId: spare.id })).deleted, true)
  assert.equal((await f.get(`${ROOT}/campaigns/${spare.id}`)).statusCode, 404)
})

dbTest('paired newsletter tools refuse missing grants and preserve personal subscriber and CRM settings', async (t) => {
  const f = await newsletterWorld(t)
  const { call } = await connect(f)
  f.person('r1', 'One')
  f.crm.provider.setConsent = async ({ recordId, at, state }) => {
    const record = f.crm.records.get(recordId)
    assert.ok(record)
    f.crm.records.set(recordId, { ...record, marketingConsent: { at, source: 'manual', state } })
  }
  const agent = await f.agent('Alert agent')
  const alerts = { agentId: agent.id, cadence: 'immediate', channel: 'off', timezone: 'Europe/London' }
  assert.ok((await call('subscriber_alert_agents_list')).agents.some((entry: { id: string }) => entry.id === agent.id))
  assert.equal((await call('subscriber_alerts_update', alerts)).agentId, agent.id)
  assert.equal((await call('subscriber_alerts_get')).agentId, agent.id)
  const consent = { recordId: 'r1', state: 'declined' }
  assert.equal((await call('record_consent_set', consent)).consent.state, 'declined')
  const standing = await f.get(`${ROOT}/records/r1`)
  assert.equal(standing.json().data.consent.state, 'declined')
  assert.equal((await call('record_get', { recordId: 'r1' })).consent.state, 'declined')
  const suppression = await f.prisma.newsletterSuppression.create({ data: { organizationId: f.seed.organizationId,
    teamId: f.seed.teamA, scopeKey: 'all', kind: 'bounced', email: 'r1@example.test' } })
  assert.equal((await call('suppression_remove', { suppressionId: suppression.id })).deleted, true)
  assert.equal(await f.prisma.newsletterSuppression.findUnique({ where: { id: suppression.id } }), null)
})
