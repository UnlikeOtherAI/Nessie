import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { registerCommsCrmMessageSuggestionRoutes } from '../src/routes/comms/crm-message-suggestions.js'
import { connectClientsMcp } from './mcp-clients-parity-fixture.js'
import type { AuthorizedActionContext, CommsCrmSuggestion, CrmObject } from '@nessie/schemas'
import { confirmSuggestionRecord, createSuggestionRecord, preflightSuggestionRecord,
  reconcileSuggestionRecord, restoreDefinitiveRefusal } from '../src/services/comms/crm-message-suggestion-actions.js'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'
import { confirmCrmMessageSuggestion, decideCrmMessageSuggestion } from
  '../src/services/comms/crm-message-suggestion-decisions.js'
import type { SuggestionCrmService } from '../src/services/comms/crm-message-suggestions.js'
import { enqueueConversationSuggestionReviews, listConversationSuggestions, suggestionView } from
  '../src/services/comms/crm-message-suggestions.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const field = (key: string, type: 'text' | 'personal_name' | 'location' | 'email' | 'phone' | 'reference',
  multiple = false) => ({ key, label: key, description: '', type, multiple, required: key === 'name',
  readOnly: false, custom: true, archivable: true, options: [], hasDefault: false })

const schema = (kind: CrmObject['kind'], objectId: string): CrmObject => ({
  kind, objectId, objectType: objectId, teamId: 'team', provider: 'deepcrm',
  nameField: 'name', authorityVersion: 'revision', schemaVersion: 'schema',
  authorityId: 'authority', canConfigure: false,
  fields: objectId === 'person' ? [field('name', 'personal_name'), field('emails', 'email', true),
    field('phones', 'phone', true)] : objectId === 'affiliation' ? [field('name', 'text'),
    field('person', 'reference'), field('business', 'reference')] : objectId === 'location'
    ? [field('name', 'text'), field('address', 'location')] : objectId === 'address'
      ? [field('name', 'text'), field('address', 'location'), { ...field('entity', 'reference'),
        targetObjectIds: ['business'] }] : objectId === 'business'
        ? [field('name', 'text'), field('phones', 'phone', true)] : [field('name', 'text')],
})

dbTest('CRM suggestions create a first-name person with affiliation, a composite address, and update a phone',
  async (t) => {
    const prisma = new PrismaClient()
    const suffix = randomUUID()
    const org = await prisma.organization.create({ data: { name: `Suggestions ${suffix}`,
      externalOrgId: `suggestions-${suffix}` } })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'CRM' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected',
      externalOrgId: org.externalOrgId, externalTeamId: `team-${suffix}` } })
    const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: randomUUID(), roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID(),
        uoaIdentity: { subject: `suggestion-${suffix}`, organizationId: org.externalOrgId!,
          teamId: team.externalTeamId!, tokenVersion: 1 },
        uoaTeamRoles: { [team.externalTeamId!]: 'member' } } }
    const authority = await prisma.commsCrmAuthority.create({ data: {
      organizationId: org.id, teamId: team.id, provider: 'deepcrm', connectionRef: 'test',
      externalOrgId: org.externalOrgId, externalTeamId: team.externalTeamId,
      profileModel: { version: 1, objects: { person: 'person', business: 'business',
        affiliation: 'affiliation', location: 'location', address: 'address' },
        relations: {}, presentations: [] },
    } })
    const conversation = await prisma.commsConversation.create({ data: {
      organizationId: org.id, topic: 'Customer email', state: 'needs_reply',
    } })
    const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: org.id,
      teamId: team.id, provider: 'email', label: 'Shared', externalAccountId: suffix,
      address: `shared-${suffix}@example.test` } })
    const managerGrant = await prisma.commsEndpointGrant.create({ data: {
      endpointId: endpoint.id, userId: actor.actor.actorId, role: 'manager',
      grantedByUserId: actor.actor.actorId,
    } })
    const stream = await prisma.commsStream.create({ data: { endpointId: endpoint.id,
      externalStreamId: suffix, customerAddress: 'casey@example.test',
      conversations: { create: { conversationId: conversation.id } } } })
    const message = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      kind: 'inbound', body: 'Jessica, our colleague, will join. Our office is at 10 Oak Road.',
      occurredAt: new Date() } })
    const writes: Array<{ scope: string | undefined; operation: string; values: Record<string, unknown> }> = []
    let nextId = 0
    const crm = {
      schema: async (_actor: unknown, scope: { kind: CrmObject['kind']; objectId?: string }) =>
        schema(scope.kind, scope.objectId ?? 'person'),
      get: async (_actor: unknown, scope: { kind: CrmObject['kind']; objectId?: string }, id: string) => ({
        schema: schema(scope.kind, scope.objectId ?? 'person'),
        record: { id, displayName: scope.kind === 'businesses' ? 'Harbour Holdings'
          : id === 'record-1' ? 'Jessica' : 'Casey Morgan', version: 'v4',
          values: { phones: ['+441111111111'] }, redactedKeys: [] },
      }),
      write: async (_actor: unknown, scope: { objectId?: string }, input: { operation: string;
        values: Record<string, unknown> }) => {
        writes.push({ scope: scope.objectId, operation: input.operation, values: input.values })
        return { state: 'done' as const, recordId: `record-${++nextId}` }
      },
      findExactEmail: async () => [] as string[],
    } as unknown as SuggestionCrmService
    const make = (input: { kind: string; displayName: string; values: Record<string, unknown>;
      businessRecordId?: string; companyName?: string; targetRecordId?: string;
      targetKind?: 'person' | 'business'; sourceKind?: 'message' | 'cc'; sourceText?: string;
      messageId?: string }) =>
      prisma.commsCrmMessageSuggestion.create({ data: { organizationId: org.id, teamId: team.id,
        conversationId: conversation.id, messageId: message.id, candidateKey: randomUUID(),
        authorityId: authority.id, authorityProvider: authority.provider,
        authorityConnectionRef: authority.connectionRef,
        authorityProviderAccountId: authority.providerAccountId,
        sourceKind: 'message', sourceText: message.body, ...input } })
    t.after(async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.$disconnect()
    })
    const person = await make({ kind: 'person', displayName: 'Jessica', values: { name: 'Jessica' },
      businessRecordId: 'harbour-1', companyName: 'Harbour Holdings' })
    const createdPerson = await createSuggestionRecord(prisma, crm, actor, person)
    assert.equal(createdPerson.state, 'done')
    assert.equal(createdPerson.row.status, 'created')
    assert.deepEqual(writes[0]?.values.name, { first: 'Jessica' })
    assert.deepEqual(writes[1]?.values.business, { objectId: 'business', recordId: 'harbour-1',
      displayName: 'Harbour Holdings' })
    const address = await make({ kind: 'location', displayName: 'Office',
      values: { address: { line1: '10 Oak Road', city: 'London', country: 'GB' } } })
    const createdAddress = await createSuggestionRecord(prisma, crm, actor, address)
    assert.equal(createdAddress.row.status, 'created')
    assert.deepEqual(writes[2]?.values.address, { line1: '10 Oak Road', city: 'London', country: 'GB' })
    const linkedAddress = await make({ kind: 'location', displayName: 'Harbour office',
      values: { address: { line1: '12 Sea Road', city: 'London' } },
      businessRecordId: 'harbour-1', companyName: 'Harbour Holdings' })
    const createdLinkedAddress = await createSuggestionRecord(prisma, crm, actor, linkedAddress)
    assert.equal(createdLinkedAddress.row.status, 'created')
    assert.deepEqual(writes[3]?.values.entity, { objectId: 'business', recordId: 'harbour-1',
      displayName: 'Harbour Holdings' })
    const phone = await make({ kind: 'contact_point', displayName: '+442222222222',
      values: { phone: '+442222222222' }, targetKind: 'person', targetRecordId: 'casey-1' })
    const updatedPhone = await createSuggestionRecord(prisma, crm, actor, phone)
    assert.equal(updatedPhone.row.status, 'created')
    assert.equal(writes[4]?.operation, 'update')
    assert.deepEqual(writes[4]?.values.phones, ['+441111111111', '+442222222222'])
    assert.equal(writes.length, 5)
    const businessPhone = await make({ kind: 'contact_point', displayName: '+443333333333',
      values: { phone: '+443333333333' }, targetKind: 'business', targetRecordId: 'harbour-1' })
    const updatedBusiness = await createSuggestionRecord(prisma, crm, actor, businessPhone)
    assert.equal(updatedBusiness.row.status, 'created')
    assert.equal(writes[5]?.scope, 'business')
    assert.equal(writes[5]?.operation, 'update')
    const visible = await listConversationSuggestions(prisma, actor, crm, conversation.id, team.id)
    assert.equal(visible.find((item) => item.id === phone.id)?.targetDisplayName, 'Casey Morgan')
    assert.equal(visible.find((item) => item.id === businessPhone.id)?.targetDisplayName,
      'Harbour Holdings')
    const cc = await make({ kind: 'person', displayName: 'maya@example.test',
      values: { email: 'maya@example.test' }, sourceKind: 'cc', sourceText: 'maya@example.test' })
    const knownCcCrm = { ...crm, findExactEmail: async () => ['already-in-crm'] } as SuggestionCrmService
    const knownCcViews = await listConversationSuggestions(prisma, actor, knownCcCrm,
      conversation.id, team.id)
    assert.equal(knownCcViews.some((item) => item.id === cc.id), false,
      'exact email already in the selected CRM is not a new-person card')
    const staleWrites = writes.length
    await assert.rejects(decideCrmMessageSuggestion({ prisma, crm: knownCcCrm,
      publish: async () => undefined }, actor, cc.id, { action: 'create', name: 'Maya' }),
    { code: 'CRM_EMAIL_ALREADY_EXISTS' })
    assert.equal(writes.length, staleWrites, 'a stale direct Create cannot duplicate the CRM person')
    assert.equal((await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: cc.id } })).status,
      'open')
    const mentioned = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      kind: 'inbound', body: 'Maya <maya@example.test> will join.', occurredAt: new Date() } })
    const mentionedPerson = await make({ kind: 'person', displayName: 'Maya',
      values: { email: 'maya@example.test' }, sourceKind: 'message',
      sourceText: mentioned.body, messageId: mentioned.id })
    const knownMentionViews = await listConversationSuggestions(prisma, actor, knownCcCrm,
      conversation.id, team.id)
    assert.equal(knownMentionViews.some((item) => item.id === mentionedPerson.id), false,
      'a message-mentioned exact email already in CRM is not a new person')
    await assert.rejects(decideCrmMessageSuggestion({ prisma, crm: knownCcCrm,
      publish: async () => undefined }, actor, mentionedPerson.id, { action: 'create' }),
    { code: 'CRM_EMAIL_ALREADY_EXISTS' })
    const invented = await make({ kind: 'person', displayName: 'Maya',
      values: { email: 'invented@example.test' }, sourceKind: 'message',
      sourceText: mentioned.body, messageId: mentioned.id })
    const unverifiedViews = await listConversationSuggestions(prisma, actor, crm,
      conversation.id, team.id)
    assert.equal(unverifiedViews.find((item) => item.id === invented.id)?.actionReason,
      'identity_lookup_unavailable')
    await assert.rejects(preflightSuggestionRecord(prisma, crm, actor, invented),
      { code: 'CRM_EMAIL_LOOKUP_UNAVAILABLE' })
    const unreadableCcCrm = { ...crm,
      findExactEmail: async (): Promise<string[]> => { throw new Error('CRM unavailable') },
    } as SuggestionCrmService
    const unreadableViews = await listConversationSuggestions(prisma, actor, unreadableCcCrm,
      conversation.id, team.id)
    assert.equal(unreadableViews.find((item) => item.id === cc.id)?.actionReason,
      'identity_lookup_unavailable')
    assert.equal(unreadableViews.find((item) => item.id === cc.id)?.canAct, false)
    assert.equal(unreadableViews.find((item) => item.id === cc.id)?.canCancel, true)
    await assert.rejects(preflightSuggestionRecord(prisma, unreadableCcCrm, actor,
      { ...cc, displayName: 'Maya' }), { code: 'CRM_EMAIL_LOOKUP_UNAVAILABLE' })
    const hiddenCc = await make({ kind: 'person', displayName: 'hidden@example.test',
      values: { email: 'hidden@example.test' }, sourceKind: 'cc',
      sourceText: 'hidden@example.test' })
    const hiddenRecordCrm = { ...crm, findExactEmail: async () => [],
      write: async () => { throw new CrmRecordError(409, 'CRM_DUPLICATE_FOUND') },
    } as SuggestionCrmService
    await assert.rejects(decideCrmMessageSuggestion({ prisma, crm: hiddenRecordCrm,
      publish: async () => undefined }, actor, hiddenCc.id, { action: 'create', name: 'Hidden' }),
    { code: 'CRM_DUPLICATE_FOUND' })
    assert.equal((await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({
      where: { id: hiddenCc.id } })).status, 'open',
    'a hidden provider duplicate cannot be marked created or left unknown')
    const unknownCc = await prisma.commsCrmMessageSuggestion.update({ where: { id: cc.id },
      data: { status: 'unknown' } })
    await assert.rejects(createSuggestionRecord(prisma, knownCcCrm, actor, unknownCc),
      { code: 'CRM_EMAIL_ALREADY_EXISTS' })
    assert.equal(await restoreDefinitiveRefusal(prisma, cc.id,
      new CrmRecordError(409, 'CRM_EMAIL_ALREADY_EXISTS')), true)
    const secondMessage = await prisma.commsMessage.create({ data: {
      conversationId: conversation.id, kind: 'inbound', body: 'Maya is copied.', occurredAt: new Date(),
    } })
    const otherCc = await make({ kind: 'person', displayName: 'maya@example.test',
      values: { email: 'maya@example.test' }, sourceKind: 'cc',
      sourceText: 'maya@example.test', messageId: secondMessage.id })
    let releaseWrite!: () => void
    let enteredWrite!: () => void
    const writing = new Promise<void>((resolve) => { enteredWrite = resolve })
    const release = new Promise<void>((resolve) => { releaseWrite = resolve })
    let ccWrites = 0
    const slowCcCrm = { ...crm, write: async () => {
      ccWrites += 1
      enteredWrite()
      await release
      return { state: 'done' as const, recordId: 'maya-created' }
    } } as SuggestionCrmService
    const slowDeps = { prisma, crm: slowCcCrm, publish: async () => undefined }
    const firstCcCreate = decideCrmMessageSuggestion(slowDeps, actor, cc.id,
      { action: 'create', name: 'Maya' })
    await writing
    const whileWriting = await listConversationSuggestions(prisma, actor, crm,
      conversation.id, team.id)
    assert.equal(whileWriting.find((item) => item.id === otherCc.id)?.actionReason,
      'identity_in_progress')
    assert.equal(whileWriting.find((item) => item.id === otherCc.id)?.canAct, false)
    await assert.rejects(decideCrmMessageSuggestion(slowDeps, actor, otherCc.id,
      { action: 'create', name: 'Maya' }), { code: 'CRM_EMAIL_CREATION_IN_PROGRESS' })
    releaseWrite()
    assert.equal((await firstCcCreate).state, 'done')
    assert.equal(ccWrites, 1, 'different message cards cannot create the same email concurrently')
    await prisma.commsCrmMessageSuggestion.update({ where: { id: cc.id }, data: {
      decidedAt: new Date(Date.now() - 10 * 60_000),
    } })
    const settledViews = await listConversationSuggestions(prisma, actor, crm,
      conversation.id, team.id)
    assert.equal(settledViews.find((item) => item.id === otherCc.id)?.actionReason,
      'needs_name', 'a completed card cannot block future rechecks indefinitely')
    const ninaMessage = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      kind: 'inbound', body: 'Nina <nina@example.test> will join.', occurredAt: new Date() } })
    const ninaPerson = await make({ kind: 'person', displayName: 'Nina',
      values: { email: 'nina@example.test' }, sourceKind: 'message',
      sourceText: ninaMessage.body, messageId: ninaMessage.id })
    const ninaCcMessage = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      kind: 'inbound', body: 'Nina copied.', occurredAt: new Date() } })
    const ninaCc = await make({ kind: 'person', displayName: 'nina@example.test',
      values: { email: 'nina@example.test' }, sourceKind: 'cc',
      sourceText: 'nina@example.test', messageId: ninaCcMessage.id })
    let releaseNina!: () => void
    let enteredNina!: () => void
    const ninaWriting = new Promise<void>((resolve) => { enteredNina = resolve })
    const ninaRelease = new Promise<void>((resolve) => { releaseNina = resolve })
    let ninaWrites = 0
    const slowNina = { ...crm, write: async () => {
      ninaWrites += 1
      enteredNina()
      await ninaRelease
      return { state: 'done' as const, recordId: 'nina-created' }
    } } as SuggestionCrmService
    const ninaDeps = { prisma, crm: slowNina, publish: async () => undefined }
    const firstNinaCreate = decideCrmMessageSuggestion(ninaDeps, actor, ninaPerson.id,
      { action: 'create' })
    await ninaWriting
    const ninaPending = await listConversationSuggestions(prisma, actor, crm,
      conversation.id, team.id)
    assert.equal(ninaPending.find((item) => item.id === ninaCc.id)?.actionReason,
      'identity_in_progress')
    await assert.rejects(decideCrmMessageSuggestion(ninaDeps, actor, ninaCc.id,
      { action: 'create', name: 'Nina' }), { code: 'CRM_EMAIL_CREATION_IN_PROGRESS' })
    releaseNina()
    assert.equal((await firstNinaCreate).state, 'done')
    assert.equal(ninaWrites, 1, 'message and CC cards reserve the same email')
    const staleConfirmation = await make({ kind: 'person', displayName: 'zoe@example.test',
      values: { email: 'zoe@example.test' }, sourceKind: 'cc', sourceText: 'zoe@example.test' })
    const awaitingCc = await prisma.commsCrmMessageSuggestion.update({ where: {
      id: staleConfirmation.id }, data: { status: 'unknown', continuation: 'provider-prompt',
      continuationStage: 'record' } })
    let confirmed = false
    const newlyKnownCrm = { ...crm, findExactEmail: async () => ['created-elsewhere'],
      confirm: async () => { confirmed = true; return { state: 'done' as const, recordId: 'wrong' } },
    } as SuggestionCrmService
    await assert.rejects(confirmSuggestionRecord(prisma, newlyKnownCrm, actor,
      awaitingCc, 'provider-prompt'), { code: 'CRM_EMAIL_ALREADY_EXISTS' })
    assert.equal(confirmed, false, 'a stale confirmation cannot write a duplicate person')
    const blockedAddress = await make({ kind: 'location', displayName: 'Unlinked office',
      values: { address: { line1: '14 Sea Road' } }, businessRecordId: 'harbour-1',
      companyName: 'Harbour Holdings' })
    const noAddressLinkCrm = { ...crm,
      schema: async (_actor: unknown, scope: { kind: CrmObject['kind']; objectId?: string }) => {
        const current = schema(scope.kind, scope.objectId ?? 'person')
        return current.objectId === 'address' ? { ...current,
          fields: current.fields.filter((item) => item.key !== 'entity') } : current
      },
    } as unknown as SuggestionCrmService
    const blockedViews = await listConversationSuggestions(prisma, actor, noAddressLinkCrm,
      conversation.id, team.id)
    assert.equal(blockedViews.find((item) => item.id === blockedAddress.id)?.actionReason, 'unsupported')
    assert.equal(blockedViews.find((item) => item.id === blockedAddress.id)?.canAct, false)
    assert.equal(authority.teamId, team.id)
    const invalid = await make({ kind: 'location', displayName: 'Missing address', values: {} })
    await assert.rejects(preflightSuggestionRecord(prisma, crm, actor, invalid),
      { code: 'CRM_ADDRESS_VALUE_REQUIRED' })
    assert.equal((await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: invalid.id } })).status,
      'open', 'preflight failure never claims an unknown outcome')
    const uncertain = await make({ kind: 'person', displayName: 'Jessica', values: { name: 'Jessica' },
      businessRecordId: 'harbour-1', companyName: 'Harbour Holdings' })
    const [firstClaim, secondClaim] = await Promise.all([1, 2].map(() =>
      prisma.commsCrmMessageSuggestion.updateMany({ where: { id: uncertain.id, status: 'open' },
        data: { status: 'unknown' } })))
    assert.deepEqual([firstClaim.count, secondClaim.count].sort(), [0, 1])
    const reconciled = await reconcileSuggestionRecord(prisma, crm, actor,
      await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: uncertain.id } }), 'record-1')
    assert.equal(reconciled.status, 'open', 'verified person may safely continue its affiliation')
    assert.equal(reconciled.providerRecordId, 'record-1')
    const confirmationCrm = { ...crm, write: async () => ({ state: 'confirmation' as const,
      message: 'Confirm creating Jessica', continuation: 'confirm-token' }) } as SuggestionCrmService
    const awaiting = await make({ kind: 'person', displayName: 'Jessica', values: { name: 'Jessica' } })
    const pending = await createSuggestionRecord(prisma, confirmationCrm, actor, awaiting)
    assert.equal(pending.state, 'confirmation')
    const reloaded = await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: awaiting.id } })
    assert.deepEqual(suggestionView(reloaded, true, 'confirmation_pending', actor.actor.actorId).confirmation,
      { message: 'Confirm creating Jessica', continuation: 'confirm-token' })
    assert.equal(suggestionView(reloaded, true, 'confirmation_pending', randomUUID()).confirmation, undefined)
    assert.equal(suggestionView(reloaded, true, 'confirmation_pending', actor.actor.actorId).canAct, false)
    assert.equal(suggestionView(reloaded, true, 'confirmation_pending', actor.actor.actorId).canCancel, false)
    const affiliationPending = await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({
      where: { id: uncertain.id } })
    assert.equal(suggestionView(affiliationPending, true, null, actor.actor.actorId).canCancel, false)
    const agentCrm = { ...crm,
      write: async () => ({ state: 'confirmation' as const,
        message: 'Confirm creating Maya', continuation: 'agent-confirm-token' }),
      confirm: async () => ({ state: 'done' as const, recordId: 'maya-1' }),
    } as SuggestionCrmService
    const agentSuggestion = await make({ kind: 'person', displayName: 'Maya', values: { name: 'Maya' } })
    const shared = { prisma, crm: agentCrm, publish: async () => undefined }
    const blocked = await make({ kind: 'person', displayName: 'Blocked', values: { name: 'Blocked' } })
    await prisma.commsEndpointGrant.update({ where: { id: managerGrant.id },
      data: { role: 'responder' } })
    await assert.rejects(decideCrmMessageSuggestion(shared, actor, blocked.id,
      { action: 'create' }), { code: 'CRM_SUGGESTION_NOT_AUTHORIZED' })
    await assert.rejects(decideCrmMessageSuggestion(shared, actor, blocked.id,
      { action: 'cancel' }), { code: 'CRM_SUGGESTION_NOT_AUTHORIZED' })
    await prisma.commsEndpointGrant.update({ where: { id: managerGrant.id },
      data: { role: 'manager' } })
    const originRun = randomUUID()
    const agentDecision = await decideCrmMessageSuggestion(shared, actor,
      agentSuggestion.id, { action: 'create' }, originRun)
    assert.equal(agentDecision.state, 'confirmation')
    await assert.rejects(confirmCrmMessageSuggestion(shared, actor, agentSuggestion.id,
      'agent-confirm-token', originRun), { code: 'CRM_CONFIRMATION_REQUIRES_PERSON' })
    const agentConfirmed = await confirmCrmMessageSuggestion(shared, actor,
      agentSuggestion.id, 'agent-confirm-token', randomUUID())
    assert.equal(agentConfirmed.state, 'done')
    assert.equal(agentConfirmed.suggestion.status, 'created')
    const rejected = await make({ kind: 'business', displayName: 'Rejected', values: {} })
    await prisma.commsCrmMessageSuggestion.update({ where: { id: rejected.id }, data: {
      status: 'unknown', continuation: 'stale', continuationStage: 'record',
      confirmationMessage: 'Stale prompt', decidedByUserId: actor.actor.actorId,
    } })
    assert.equal(await restoreDefinitiveRefusal(prisma, rejected.id,
      new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')), true)
    const restored = await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: rejected.id } })
    assert.equal(restored.status, 'open')
    assert.equal(restored.continuation, null)
    assert.equal(restored.confirmationMessage, null)
    await prisma.commsCrmMessageSuggestion.update({ where: { id: rejected.id },
      data: { status: 'unknown' } })
    assert.equal(await restoreDefinitiveRefusal(prisma, rejected.id,
      new CrmRecordError(502, 'CRM_UPSTREAM_ERROR')), false)
    assert.equal((await prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: rejected.id } })).status,
      'unknown', 'ambiguous provider failures cannot trigger a duplicate create')
    const senderContact = await prisma.commsContact.create({ data: {
      organizationId: org.id, teamId: team.id } })
    const identity = await prisma.commsContactIdentity.create({ data: {
      organizationId: org.id, teamId: team.id, contactId: senderContact.id, provider: 'email',
      senderKey: 'casey@example.test', firstSeenAt: new Date(), lastSeenAt: new Date(),
    } })
    await prisma.commsStream.update({ where: { id: stream.id }, data: { identityId: identity.id } })
    await prisma.commsContactIdentityAssignment.create({ data: {
      identityId: identity.id, authorityId: authority.id, kind: 'person', provider: 'deepcrm',
      objectId: 'person', providerRecordId: 'casey-1', requestId: randomUUID(),
      sourceContactId: senderContact.id, resultContactId: senderContact.id, resultRevision: 1,
      actorUserId: actor.actor.actorId,
    } })
    const contextMessage = await prisma.commsMessage.create({ data: {
      conversationId: conversation.id, streamId: stream.id, kind: 'inbound',
      body: 'Another colleague will join.', occurredAt: new Date(),
    } })
    const failedContextCrm = { ...crm,
      get: async () => { throw new Error('CRM read failed') },
    } as unknown as SuggestionCrmService
    const noProfile = { access: { catalog: async () => { throw new Error('unexpected') } },
      relations: { list: async () => { throw new Error('unexpected') } } } as never
    assert.equal(await enqueueConversationSuggestionReviews(prisma, actor, failedContextCrm,
      noProfile, conversation.id, team.id, false, contextMessage.id), 'deferred')
    const failedReview = await prisma.commsCrmMessageReview.findUniqueOrThrow({
      where: { messageId: contextMessage.id } })
    assert.equal(failedReview.status, 'unavailable')
    assert.equal(failedReview.reviewedAt, null)
    assert.equal(failedReview.contextReviewedAt, null)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: {
      startsWith: `comms-crm-suggestion-review:${contextMessage.id}:viewer:` } } }), 0)
    assert.equal(await enqueueConversationSuggestionReviews(prisma, actor, crm,
      noProfile, conversation.id, team.id, false, contextMessage.id), 'deferred',
    'ordinary GET does not hot-loop a failed CRM read')
    assert.equal(await enqueueConversationSuggestionReviews(prisma, actor, crm,
      noProfile, conversation.id, team.id, true, contextMessage.id), 'pending',
    'explicit Retry can requeue with a live CRM card')
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: {
      startsWith: `comms-crm-suggestion-review:${contextMessage.id}:viewer:` } } }), 1)
    const mcpAdd = await make({ kind: 'person', displayName: 'MCP Add', values: { name: 'MCP Add' } })
    const mcpCancel = await make({ kind: 'person', displayName: 'MCP Cancel', values: { name: 'MCP Cancel' } })
    const mcpReconcile = await make({ kind: 'person', displayName: 'Casey Morgan', values: { name: 'Casey Morgan' } })
    await prisma.commsCrmMessageSuggestion.update({ where: { id: mcpReconcile.id }, data: { status: 'unknown' } })
    const service = { prisma, crm: agentCrm, profile: {} as never, logger: { warn: () => undefined },
      publish: async () => undefined }
    const { call, url } = await connectClientsMcp(t, { prisma, actor, projectId: project.id,
      externalOrgId: org.externalOrgId!, externalTeamId: team.externalTeamId! }, { crmSuggestions: service },
    (app, deps) => registerCommsCrmMessageSuggestionRoutes(app, deps, service))
    const list = await call<{ suggestions: CommsCrmSuggestion[] }>('nessie_clients_crm_suggestion_list',
      { conversationId: conversation.id })
    assert.equal(list.suggestions.find(item => item.id === mcpAdd.id)?.canAct, true)
    assert.equal(list.suggestions.find(item => item.id === mcpAdd.id)?.canAlways, false)
    const retry = await call<{ reviewStatus: string }>('nessie_clients_crm_suggestion_act',
      { action: 'retry', conversationId: conversation.id, messageId: message.id })
    assert.ok(['pending', 'deferred'].includes(retry.reviewStatus))
    const accepted = await call<{ state: string; continuation: string }>('nessie_clients_crm_suggestion_act',
      { action: 'decide', suggestionId: mcpAdd.id, decision: 'create' })
    assert.equal(accepted.state, 'confirmation', JSON.stringify(accepted))
    const confirmedOverMcp = await call<{ suggestion: CommsCrmSuggestion }>('nessie_clients_crm_suggestion_act',
      { action: 'confirm', suggestionId: mcpAdd.id, continuation: accepted.continuation, confirmed: true })
    assert.equal(confirmedOverMcp.suggestion.status, 'created')
    await prisma.commsEndpointGrant.update({ where: { id: managerGrant.id }, data: { role: 'responder' } })
    const denied = await call<{ code: string }>('nessie_clients_crm_suggestion_act',
      { action: 'decide', suggestionId: mcpCancel.id, decision: 'cancel' })
    assert.equal(denied.code, 'CRM_SUGGESTION_NOT_AUTHORIZED')
    await prisma.commsEndpointGrant.update({ where: { id: managerGrant.id }, data: { role: 'manager' } })
    const cancelled = await call<{ suggestion: CommsCrmSuggestion }>('nessie_clients_crm_suggestion_act',
      { action: 'decide', suggestionId: mcpCancel.id, decision: 'cancel' })
    assert.equal(cancelled.suggestion.status, 'cancelled')
    const reconciledOverMcp = await call<{ suggestion: CommsCrmSuggestion }>('nessie_clients_crm_suggestion_act',
      { action: 'reconcile', suggestionId: mcpReconcile.id, recordId: 'casey-1' })
    assert.equal(reconciledOverMcp.suggestion.status, 'created')
    const readback = await fetch(`${url}/api/comms/conversations/${conversation.id}/crm-suggestions`)
    assert.equal(readback.status, 200)
    const { data } = await readback.json() as { data: { suggestions: CommsCrmSuggestion[] } }
    assert.equal(data.suggestions.find(item => item.id === mcpAdd.id)?.status, 'created')
    assert.equal(data.suggestions.find(item => item.id === mcpCancel.id)?.status, 'cancelled')
    await prisma.commsCrmAuthority.update({ where: { id: authority.id },
      data: { connectionRef: 'a-different-crm-account' } })
    await assert.rejects(preflightSuggestionRecord(prisma, crm, actor, phone),
      { code: 'CRM_AUTHORITY_CHANGED' }, 'a switched CRM cannot interpret an old provider record ID')
  })
