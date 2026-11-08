import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { createPolicyRule } from '../src/services/policy-rules.js'

export const nativeDisclosureDbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
export const createNativeDisclosureFixture = async () => {
  assert.ok(nativeDisclosureDbAvailable, 'Use an exclusive migrated clients_finance database')
  const prisma = new PrismaClient(), suffix = randomUUID()
  const user = await prisma.user.create({ data: { uoaSub: 'native-disclosure-' + suffix, superAdmin: true } })
  const org = await prisma.organization.create({ data: { externalOrgId: 'native-disclosure-' + suffix } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Native disclosure' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: 'native-disclosure-team-' + suffix } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id,
    projectId: project.id, label: 'Disclosure fixture', slug: 'disclosure-' + suffix, visibility: 'public' } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const message = await prisma.message.create({ data: { threadId: thread.id, userId: user.id,
    role: 'user', content: 'Ukaž mi původní snapshot, prosim.' } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    name: 'Native disclosure fixture', visibility: 'team', toolPolicy: { native_disclosure_fixture: true } } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: agent.id },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: suffix,
      effectiveUserId: user.id, agentId: agent.id, channelId: channel.id, threadId: thread.id,
      toolId: 'native_disclosure_fixture', uoaIdentity: { subject: user.uoaSub!,
        organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 1 } } })
  const human = await createFinanceHumanAuthority(prisma, source, [team.externalTeamId!])
  const actor = await human.admit()
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running',
    triggerMessageId: message.id, authorityCapturePending: false,
    authorizationOrigin: captureActorAuthorityReference(actor) as Prisma.InputJsonValue } })
  const grants = []
  for (const resourceType of ['finance_forecast', 'finance_issuer'] as const)
    for (const [actorType, actorId] of [['user', user.id], ['agent', agent.id]] as const)
      grants.push(await createPolicyRule(prisma, { organizationId: org.id, scope: 'team', scopeId: team.id,
        resourceType, action: 'view', effect: 'allow', createdBy: user.id, bindings: [{ actorType, actorId }] }))
  const ledgerId = randomUUID(), issuerId = randomUUID()
  await prisma.$transaction(async tx => {
    await tx.financeNativeLedger.create({ data: { id: ledgerId, organizationId: org.id, teamId: team.id } })
    await tx.financeNativeIssuer.create({ data: { id: issuerId, ledgerId } })
  })
  let version = 0
  // Raw fixture DML establishes immutable source evidence only; this is not a production issuer writer.
  const appendConfiguration = async () => {
    version++
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-native:' + ledgerId},0))`
      const operationId = randomUUID()
      const configuration = { schemaVersion: 1, reference: { organizationId: org.id, teamId: team.id,
        issuerId, configurationVersion: version }, business: { legalName: 'Synthetic issuer ' + version,
        registrations: [], taxRegistrations: [] }, issuingCountryCode: null, defaultCurrencyCode: null,
      ruleset: null, retentionPolicy: null }
      const hash = createHash('sha256').update(JSON.stringify(configuration)).digest('hex')
      await tx.financeNativeOperation.create({ data: { id: operationId, ledgerId, key: randomUUID(),
        contractVersion: 1, inputHash: hash, humanSubject: user.uoaSub!, action: 'issuer.configure', resultId: issuerId } })
      await tx.financeNativeIssuerVersion.create({ data: { ledgerId, issuerId, version,
        configuration, configurationHash: hash, operationId } })
      await tx.financeNativeEvent.create({ data: { ledgerId, sequence: 0n, operationId,
        kind: 'issuer.configure', entityId: issuerId, effectiveAt: new Date('2026-11-08T00:00:00Z') } })
    })
    return String((await prisma.financeNativeLedger.findUniqueOrThrow({ where: { id: ledgerId } })).lastSequence)
  }
  const watermark = await appendConfiguration()
  const sink = createConsumedSourceSink()
  sink.openRequestedReads({ messageId: message.id, userId: user.id, scopeKeys: new Set(['user:' + user.id]) })
  // Native evidence is append-only. Preserve these scoped rows for the exclusive database's disposal.
  const close = async () => { await human.close(); await prisma.$disconnect() }
  return { prisma, user, org, team, channel, thread, message, agent, source, actor, human, run,
    runtime: { runId: run.id }, ledgerId, issuerId, watermark, sink, grants, appendConfiguration, close }
}
