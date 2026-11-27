import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { FileService } from '@nessie/runtime'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { createFinanceClientFixture, FINANCE_TEST_ENDPOINT } from './finance-clients-fixture.js'
import { createFinanceDraftService } from '../src/services/finance-drafts/service.js'
import { registerFinanceDraftRoutes } from '../src/routes/finance-drafts.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import type { RouteDeps } from '../src/routes/types.js'

export const draftEntered = <T>(value: T) => ({ value, source: { kind: 'entered' } })
export const createFinanceDraftFixture = async (options: { authorityLifetimeSeconds?: number;
  transactionTimeoutMs?: number } = {}) => {
  const f = await createFinanceClientFixture(options)
  const capability = await f.service.capabilities(f.state.actor)
  if (capability.state !== 'ready') throw Error('Fixture CRM binding is not ready')
  const human = f.human
  const reference = { organizationId: f.org.id, teamId: f.team.id, provider: 'deepcrm' as const,
    authorityBindingId: capability.binding.authorityBindingId,
    nativeObjectId: f.state.companyObjectId, nativeRecordId: 'record-1' }
  const content = (recordId = 'record-1', price = '100') => FinanceDraftContentSchema.parse({ schemaVersion: 1,
    billTo: { role: 'business', reference: { ...reference, nativeRecordId: recordId }, commercial: {
      legalName: draftEntered('Accepted document name') } }, serviceLocation: null, deliveryContact: null,
    payer: null, issuerIntent: {}, currency: draftEntered('GBP'), issueDate: null, dueDate: null, terms: null,
    lines: [{ lineId: 'line-1', description: draftEntered('Commercial work'), quantity: draftEntered('1'),
      unitPrice: draftEntered(price), discountPercent: draftEntered('0'),
      tax: draftEntered({ mode: 'exclusive', components: [{ componentId: 'tax', ratePercent: '20' }] }) }], evidence: [] })
  const request = (recordId = 'record-1', price = '100') => ({ contractVersion: 1 as const, key: randomUUID(),
    draftId: randomUUID(), expectedRevision: 0, content: content(recordId, price) })
  const grants = []
  for (const action of ['view', 'create', 'edit', 'revoke', 'admin'] as const) grants.push(await createPolicyRule(f.prisma, {
    organizationId: f.org.id, scope: 'team', scopeId: f.team.id, resourceType: 'finance_draft', action,
    effect: 'allow', createdBy: f.state.actor.actor.actorId,
    bindings: [{ actorType: 'user', actorId: f.state.actor.actor.actorId }],
  }))
  let byteReads = 0
  const fileService = { openStream: async (id: string, organizationId: string) => {
    byteReads++
    const attachment = await f.prisma.attachment.findFirst({ where: { id, organizationId } })
    return attachment ? { attachment, stream: Readable.from(['document bytes']) } : null
  } } as unknown as FileService
  const deps = { prisma: f.prisma, fileService, crmEndpoint: FINANCE_TEST_ENDPOINT, clients: f.service }
  const drafts = createFinanceDraftService(deps)
  const routeDeps = { prisma: f.prisma, requireActorContext: () => f.state.actor, requireUserActor: () => true,
    requireSuperAdmin: async () => true, parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: () => true, config: { mode: 'hosted' },
    allowedCorsOrigins: new Set(['https://app.example.test']) } as unknown as RouteDeps
  registerFinanceDraftRoutes(f.app, routeDeps, drafts)
  const headers = { origin: 'https://app.example.test' }
  const save = (body: ReturnType<typeof request>) => f.app.inject({ method: 'PUT',
    url: '/api/finance/drafts/' + body.draftId, headers, payload: body })
  const linkedFile = async (teamId = f.team.id) => {
    const holderTeam = await f.prisma.team.findFirstOrThrow({ where: { id: teamId,
      project: { organizationId: f.org.id } }, select: { projectId: true } })
    const channel = await f.prisma.channel.create({ data: { organizationId: f.org.id, teamId,
      projectId: holderTeam.projectId, slug: 'file-holder-' + randomUUID(), label: 'File holder' } })
    const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
    const message = await f.prisma.message.create({ data: { threadId: thread.id, role: 'user', content: 'Source',
      userId: f.state.actor.actor.actorId, replyParticipantIds: [] } })
    const attachment = await f.prisma.attachment.create({ data: { organizationId: f.org.id,
      uploaderId: f.state.actor.actor.actorId, messageId: message.id, kind: 'file', mime: 'text/plain',
      filename: 'commercial-evidence.txt', sizeBytes: 14n, storageKey: 'fixture/' + randomUUID() } })
    return { attachment, channel }
  }
  // Draft history has no legal retention/erasure policy yet. Do not bypass its SQL guards for test cleanup.
  // Retain the dedicated database and failure history until the coordinator verifies a corrected rerun.
  const close = async () => { await f.app.close(); await human.close(); await f.prisma.$disconnect() }
  return { ...f, human, reference, content, request, save, drafts, deps, grants, linkedFile, headers,
    byteReads: () => byteReads, close }
}
