import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { McpTimeoutError, type McpToolResult } from '@nessie/mcp-client'
import type { DeepCrmMcpIdentityService, DeepCrmHumanToolCall } from '@nessie/runtime'

import type { DeepCrmToolCaller } from '../../src/run/deepcrm-transport.js'

/*
 * One website chat visitor who gave an email, against real rows: an
 * organisation bound to UOA with its owner as the widget's CRM identity (and
 * their linked UOA identity), the widget's `web` endpoint, the visitor, their
 * contact, identity, stream and conversation, and — unless a case says
 * otherwise — the team's DeepCRM choice. DeepCRM itself is a recording fake.
 */

export const MCP_URL = 'https://api.deepcrm.live/mcp'
export const FIRST_PAGE_URL = 'https://www.harbour-books.example/pricing?campaign=autumn'
export const TERMS_URL = 'https://www.harbour-books.example/terms'
export const CONSENT_AT = new Date('2026-10-16T09:30:00.000Z')
export const CONSENT_TEXT = 'I agree that Harbour Books keeps my email to answer me.'

export type CaptureSeed = {
  prisma: PrismaClient
  organizationId: string
  teamId: string
  endpointId: string
  ownerId: string
  visitorRowId: string
  conversationId: string
  conversationCreatedAt: Date
  contactId: string
  uoa: { organizationId: string; teamId: string; subject: string }
  /** The visitor's own words for themselves: what no log line may carry. */
  name: string | null
  email: string
}

export const seedVisitor = async (input: {
  crm?: 'deepcrm' | null
  name?: string | null
  /** `without_sentence`: an agreement recorded before the sentence was kept with it. */
  consent?: boolean | 'without_sentence'
}): Promise<CaptureSeed & { cleanup: () => Promise<void> }> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const uoa = { organizationId: `uoa-org-${suffix}`, teamId: `uoa-team-${suffix}`, subject: `uoa-subject-${suffix}` }
  const owner = await prisma.user.create({
    data: { email: `wc-crm-owner-${suffix}@example.test`, displayName: 'Ondrej Owner' },
  })
  const organization = await prisma.organization.create({
    data: { name: `Website chat CRM ${suffix}`, externalOrgId: uoa.organizationId },
  })
  const cleanup = async () => {
    await prisma.commsConversation.deleteMany({ where: { organizationId: organization.id } })
    const endpoints = await prisma.commsEndpoint.findMany({
      where: { organizationId: organization.id }, select: { id: true },
    })
    // The managers' alert a refused capture queued, so nothing is left for a poller.
    for (const { id } of endpoints) {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `clients-attention:website-chat-crm:${id}:` } } })
    }
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: owner.id } })
    await prisma.$disconnect()
  }
  try {
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: owner.id, role: 'owner' } })
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Shop' } })
    const team = await prisma.team.create({
      data: { projectId: project.id, name: 'Shop', externalOrgId: uoa.organizationId, externalTeamId: uoa.teamId },
    })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
    await prisma.productAccountLink.create({ data: {
      organizationId: organization.id, userId: owner.id, productSlug: 'nessie', status: 'linked',
      uoaSub: uoa.subject, uoaTokenVersion: 4, activeOrgId: uoa.organizationId, activeTeamId: uoa.teamId,
    } })
    const endpoint = await prisma.commsEndpoint.create({ data: {
      organizationId: organization.id, teamId: team.id, provider: 'web', externalAccountId: `wc_${suffix}`,
      label: 'Harbour Books website', address: 'harbour-books.example', status: 'active',
    } })
    await prisma.commsWebsiteChatWidget.create({ data: {
      endpointId: endpoint.id, organizationId: organization.id, teamId: team.id, key: `wc_${suffix}`,
      appearance: {}, intake: {}, limits: {}, crmIdentityUserId: owner.id,
    } })
    const name = input.name === undefined ? 'Zdeňka Nováková-Kaplanová' : input.name
    const email = `zdenka.${suffix.slice(0, 8)}@harbour-mail.example`
    const visitorId = `v_${suffix}`
    const visitor = await prisma.commsWebsiteChatVisitor.create({ data: {
      endpointId: endpoint.id, visitorId, tokenHash: 'not-a-real-hash', name, email,
      firstPageUrl: FIRST_PAGE_URL,
      ...(input.consent ? { consentAcceptedAt: CONSENT_AT, consentUrl: TERMS_URL } : {}),
      ...(input.consent === true ? { consentText: CONSENT_TEXT } : {}),
    } })
    const contact = await prisma.commsContact.create({ data: { organizationId: organization.id, teamId: team.id } })
    const now = new Date()
    const identity = await prisma.commsContactIdentity.create({ data: {
      organizationId: organization.id, teamId: team.id, contactId: contact.id, provider: 'web',
      senderKey: visitorId, firstSeenAt: now, lastSeenAt: now,
    } })
    const stream = await prisma.commsStream.create({ data: {
      endpointId: endpoint.id, externalStreamId: visitorId, customerAddress: email, identityId: identity.id,
    } })
    const conversation = await prisma.commsConversation.create({
      data: { organizationId: organization.id, topic: 'Website chat' },
    })
    await prisma.commsConversationStream.create({ data: { conversationId: conversation.id, streamId: stream.id } })
    if ((input.crm === undefined ? 'deepcrm' : input.crm) === 'deepcrm') {
      await prisma.commsCrmAuthority.create({ data: {
        organizationId: organization.id, teamId: team.id, provider: 'deepcrm', connectionRef: 'deep-crm',
        externalOrgId: uoa.organizationId, externalTeamId: uoa.teamId,
        objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails',
      } })
    }
    return {
      prisma, organizationId: organization.id, teamId: team.id, endpointId: endpoint.id, ownerId: owner.id,
      visitorRowId: visitor.id, conversationId: conversation.id, conversationCreatedAt: conversation.createdAt,
      contactId: contact.id, uoa, name, email, cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/** The signer, recording whom each call was signed as; a person's own headers are the only kind used. */
export const recordingSigner = (options: { refuse?: Error } = {}) => {
  const calls: DeepCrmHumanToolCall[] = []
  const identity: DeepCrmMcpIdentityService = {
    appCredentialHeaders: () => ({ Authorization: 'Bearer dck_test_key_000000000000000000000000' }),
    humanToolCallHeaders: async (call) => {
      calls.push(call)
      if (options.refuse) throw options.refuse
      return { 'X-UOA-Delegation': 'delegation', 'X-Nessie-Context': `context:${call.tool}` }
    },
    agentToolCallHeaders: async () => { throw new Error('the capture never signs as an agent') },
    listCallHeaders: async () => { throw new Error('the capture never lists') },
  }
  return { identity, calls }
}

const answer = (structuredContent: Record<string, unknown>): McpToolResult => ({
  isError: false, content: [], structuredContent,
})
const refusal = (code: string): McpToolResult => ({
  isError: true, content: [], structuredContent: { code, message: 'Refused by policy.', next: 'fatal' },
})

export type FakeDeepCrm = {
  callTool: DeepCrmToolCaller
  calls: Array<{ tool: string; args: Record<string, unknown> }>
  callsTo: (tool: string) => Array<Record<string, unknown>>
}

/**
 * DeepCRM's `standard_crm` person: a `personal_name`, unique `emails`, and —
 * unless a case drops it — the `source` choice with `inbound`.
 */
export const fakeDeepCrm = (options: {
  existing?: { id: string; email: string; name: string }
  withSource?: boolean
  refuse?: { tool: string; code: string }
  outage?: string
} = {}): FakeDeepCrm => {
  const calls: FakeDeepCrm['calls'] = []
  const callTool: DeepCrmToolCaller = async ({ toolName, args }) => {
    calls.push({ tool: toolName, args })
    if (options.outage === toolName) throw new McpTimeoutError('DeepCRM did not answer', 20_000)
    if (options.refuse?.tool === toolName) return refusal(options.refuse.code)
    if (toolName === 'crm_records_query') {
      const { existing } = options
      return answer({ records: existing ? [{
        id: existing.id, display_name: existing.name, version: 3, data: { emails: [existing.email] },
      }] : [] })
    }
    if (toolName === 'crm_schema_get') {
      return answer({ attributes: [
        { slug: 'name', type: 'personal_name', is_multi: false },
        { slug: 'emails', type: 'email', is_multi: true },
        ...(options.withSource === false ? [] : [{ slug: 'source', type: 'select', is_multi: false, config: {
          options: [{ id: 'inbound', label: 'Inbound' }, { id: 'outbound', label: 'Outbound' }],
        } }]),
      ] })
    }
    if (toolName === 'crm_record_create') {
      const data = args.data as { name: { full: string }; emails: string[] }
      return answer({ record: { id: 'rec-created', display_name: data.name.full, version: 1, data } })
    }
    if (toolName === 'crm_activity_log' || toolName === 'crm_note_add') {
      return answer({ record: { id: `${toolName}-${calls.length}`, display_name: 'Activity', version: 1, data: {} } })
    }
    throw new Error(`the capture called ${toolName}`)
  }
  return {
    callTool, calls,
    callsTo: (tool) => calls.filter((call) => call.tool === tool).map((call) => call.args),
  }
}
