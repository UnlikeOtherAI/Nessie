import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing, prepareActorHumanAuthority,
  QueueRetryAfterError, toEncryptionKeyRing } from '@nessie/runtime'
import { resolveHostedEmailSend, prepareHostedEmailApproval } from '../../src/run/execute/hosted-email-send.js'
import { createToolApprovalRequest } from '../../src/run/execute/tool-approval-requests.js'
import { queueHostedEmailSend } from '../../src/run/execute/queue-hosted-email-send.js'
import { loadAgentMailboxForRun } from '../../src/run/pa-tools/agent-email-context.js'
import { assertExternalReplyDelivery } from '../../src/control/agent-email/external-reply.js'
import { dispatchQueuedEmail } from '../../src/control/agent-email/outbound.js'
import { externalEmailFixture, mailEnvironment } from './agent-email-external-fixture.js'
import { createAgentMailbox, updateAgentMailbox, retireAgentMailbox } from '@nessie/team-admin'
import { runDatabaseTest } from './support.js'

const encryption = 'isolated-agent-email-authority-encryption'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

runDatabaseTest('bound reviewed email retries an authority outage and sends only under its original captured proof', async () => {
  const restore = mailEnvironment(), f = await externalEmailFixture()
  const proofId = randomUUID(), laterProofId = randomUUID()
  const now = Date.now()
  let outage = false, sends = 0, requests = 0
  try {
    const identity = { subject: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
      tokenVersion: 3, assuranceCredentialId: proofId }
    const origin = { userId: f.seed.user.id, consentId: randomUUID(), uoaIdentity: identity }
    await f.prisma.$transaction(async tx => {
      // Transitional product FK only; migration650 replaces this with a stable User reference.
      await tx.organizationMember.updateMany({ where: { organizationId: f.seed.org.id }, data: { role: null } })
      await tx.teamMember.deleteMany({ where: { teamId: f.seed.team.id } })
      await tx.user.update({ where: { id: f.seed.user.id }, data: {
        uoaSub: identity.subject, email: null, displayName: null } })
      await tx.organization.update({ where: { id: f.seed.org.id }, data: {
        externalOrgId: identity.organizationId, name: null } })
      await tx.team.update({ where: { id: f.seed.team.id }, data: { externalOrgId: identity.organizationId,
        externalTeamId: identity.teamId, name: null } })
      await tx.agentMailbox.update({ where: { id: f.seed.mailbox.id }, data: { inferenceOrigin: origin } })
      await tx.emailMessageProcessing.update({ where: { messageId: f.source.id },
        data: { authorizationOrigin: origin } })
      for (const id of [proofId, laterProofId]) await tx.uoaAssuranceCredential.create({ data: {
        id, assuranceId: `upstream-${id}`, clientDomain: settings.sourceDomain,
        subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
        tokenVersion: identity.tokenVersion, expiresAt: new Date(now + 600_000),
        ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `confidential-${id}`),
      } })
    })
    const resolver = createUoaAssuranceResolver(f.prisma, encryption)
    const createAdmission = () => createUoaHumanAdmission(f.prisma, { settings, assuranceResolver: resolver,
      resolveHost: async () => ['93.184.216.34'], fetchImpl: async (url: URL) => {
        requests++
        if (outage) return new Response('{}', { status: 503 })
        return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
          ok: true, active: true, assurance_id: `upstream-${proofId}`, policy_generation: 1, method: 'sso',
          expires_at: new Date(now + 600_000).toISOString(), recheck_by: new Date(now + 60_000).toISOString(),
        } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
          team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
      } })
    let admission = createAdmission()
    const prepared = await prepareActorHumanAuthority(admission, { ...f.payload.actorContext,
      actionContext: { ...f.payload.actorContext.actionContext, uoaIdentity: identity } })
    assert.ok(prepared.actorContext)
    const actor = prepared.actorContext!
    const writeScope = { mailboxId: f.seed.mailbox.id, organizationId: f.seed.org.id, teamId: f.seed.team.id }
    const secondAgent = await f.prisma.agent.create({ data: { organizationId: f.seed.org.id,
      teamId: f.seed.team.id, projectId: f.seed.project.id, name: 'Independent product agent', role: 'assistant' } })
    const beforeWriteRequests = requests
    const secondMailbox = await createAgentMailbox(f.prisma, { agentId: secondAgent.id,
      organizationId: f.seed.org.id, teamId: f.seed.team.id, localPart: `atomic-${randomUUID()}`,
      defaultDomain: 'team.example.nessie.works', createdByUserId: f.seed.user.id, inferenceOrigin: origin },
    { actorContext: actor })
    assert.equal(secondMailbox.agentId, secondAgent.id)
    assert.equal(await retireAgentMailbox(f.prisma, { mailboxId: secondMailbox.id,
      organizationId: f.seed.org.id, teamId: f.seed.team.id }, { actorContext: actor }), true)
    assert.ok(await updateAgentMailbox(f.prisma, { ...writeScope, sendPolicy: 'approval' }, { actorContext: actor }))
    assert.equal(await updateAgentMailbox(f.prisma, { ...writeScope, sendPolicy: 'approval' }), null,
      'a bound writer cannot omit its original prepared actor')
    assert.equal(await updateAgentMailbox(f.prisma, { ...writeScope, enabled: true,
      inferenceOrigin: { ...origin, uoaIdentity: { ...identity, assuranceCredentialId: laterProofId } } },
    { actorContext: actor }), null, 'a writer cannot publish a substituted consent proof')
    assert.equal(requests, beforeWriteRequests, 'mailbox transaction never starts HTTP')
    f.context.uoaAssuranceResolver = resolver
    const first = await resolveHostedEmailSend(f.prisma, f.context, actor,
      { text: 'An explicitly reviewed reply.' }, 'bound-original-call', f.payload.messageId)
    assert.equal(first.args.frozenEmailSend.authorizerOrigin?.uoaIdentity?.assuranceCredentialId, proofId)
    const preparation = await prepareHostedEmailApproval(f.prisma, f.context, first, { actorContext: actor })
    const approval = await createToolApprovalRequest(f.prisma, { actorContext: actor, context: f.context,
      args: first.args, interactive: false, messageId: f.payload.messageId, toolCallId: 'bound-original-call',
      toolName: 'email_send', requiredApproverUserId: f.seed.user.id, prepare: preparation.emailPreparation })
    const approved = await f.prisma.approvalRequest.update({ where: { id: approval.id }, data: {
      status: 'approved', resolverId: f.seed.user.id, resolvedAt: new Date() } })
    const continuation = await f.prisma.run.create({ data: { agentId: f.seed.agent.id,
      threadId: f.context.run.threadId, status: 'running', continuationOfRunId: f.context.run.id,
      triggerMessageId: f.payload.messageId } })
    const resumedActor = { ...actor, approval: { approvalId: approval.id,
      approvalProof: approved.continuationToken, approverId: f.seed.user.id } }
    const context = { ...f.context, run: continuation }
    const capability = await resolveHostedEmailSend(f.prisma, context, resumedActor,
      { text: 'An explicitly reviewed reply.' }, 'bound-resume-call', f.payload.messageId)
    const mailbox = await loadAgentMailboxForRun(f.prisma, { agentId: f.seed.agent.id,
      organizationId: f.seed.org.id, teamId: f.seed.team.id, userId: f.seed.user.id,
      uoaIdentity: identity, actorContext: resumedActor, assuranceResolver: resolver })
    assert.ok(mailbox)
    const queued = await queueHostedEmailSend(f.prisma, { mailbox, capability, actorContext: resumedActor,
      humanAuthorityAdmission: admission, organizationId: f.seed.org.id,
      runId: continuation.id, uoaIdentity: identity })
    const deps = { ...f.executionDeps, humanAuthorityAdmission: admission,
      config: mailbox.config, transport: { ...mailbox.transport, sendRaw: async () => {
        sends++; return { sesMessageId: 'bound-original-send' }
      } } }
    // A restarted worker has no in-memory allow; the queued source remains the same credential.
    outage = true
    admission = createAdmission()
    deps.humanAuthorityAdmission = admission
    await assert.rejects(dispatchQueuedEmail(deps, queued.id), QueueRetryAfterError)
    assert.equal(sends, 0)
    assert.equal((await f.prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })).deliveryState, 'queued')
    outage = false
    assert.equal((await dispatchQueuedEmail(deps, queued.id)).status, 'sent')
    assert.equal(sends, 1)
    const sent = await f.prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
    const fresh = await prepareActorHumanAuthority(admission, actor)
    assert.ok(fresh.actorContext)
    await f.prisma.uoaAssuranceCredential.update({ where: { id: proofId }, data: { revokedAt: new Date() } })
    assert.equal(await updateAgentMailbox(f.prisma, { ...writeScope, displayName: 'replacement' },
      { actorContext: fresh.actorContext }), null)
    assert.equal(await retireAgentMailbox(f.prisma, writeScope, { actorContext: fresh.actorContext }), false)
    const unchanged = await f.prisma.agentMailbox.findUniqueOrThrow({ where: { id: writeScope.mailboxId } })
    assert.equal(unchanged.retiredAt, null)
    await assert.rejects(assertExternalReplyDelivery(f.prisma, sent, { humanAuthorityAdmission: admission }),
      QueueRetryAfterError, 'another valid credential cannot replace the reviewed original source')
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.seed.org.id,
      role: { not: null } } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.seed.team.id } }), 0)
  } finally {
    await f.prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: [proofId, laterProofId] } } })
    await f.cleanup(); restore()
  }
})
