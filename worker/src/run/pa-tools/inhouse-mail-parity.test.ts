import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  DEV_SECTION_SCOPE,
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS,
} from '@nessie/runtime'
import {
  ChannelsInboxUnreadResponseSchema,
  parseOrganizationId,
} from '@nessie/schemas'

import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { buildMailboxRoutingBlock } from '../execute/mailbox-routing.js'
import { TICKET_WORK_PERSON_TOOL_IDS } from '../execute/ticket-work-setup.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  runChannelsInboxUnreadTool,
  runChannelsMarkReadTool,
} from './channels-inbox-tools.js'
import {
  CONFIRM_SHARED_PROJECT_ERROR,
  runMailCreateTicketTool,
} from './mail-bridge-tools.js'
import {
  ACCOUNT, AGENT, CHANNEL, ORGANIZATION, TEAM, USER, makeBridgeContext,
} from './mail-bridge.fixture.js'

const PROJECT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const THREAD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

const REQUIRED_WAVE3_TOOLS = [
  'mailbox_accounts_list',
  'mailbox_folders_list',
  'mailbox_search',
  'mailbox_read',
  'mailbox_attachment_read',
  'mailbox_attachment_save',
  'mailbox_organise',
  'mailbox_mark_read',
  'mailbox_compose',
  'mailbox_send',
  'gmail_accounts_list',
  'm365_accounts_list',
  'm365_folders_list',
  'm365_search',
  'm365_thread_read',
  'm365_attachment_read',
  'm365_attachment_save',
  'm365_organise',
  'm365_compose',
  'm365_send',
  'mail_create_ticket',
  'mail_send_to_finance',
  'mail_calendar_rsvp',
  'channels_inbox_unread',
  'channels_threads_list',
  'channels_mark_read',
] as const

test('runtime tool catalog includes all Wave 3 parity tools with valid summaries and zero blocked copy', () => {
  const byId = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))
  for (const toolId of REQUIRED_WAVE3_TOOLS) {
    const tool = byId.get(toolId)
    assert.ok(tool, `missing builtin tool definition: ${toolId}`)
    assert.equal(tool.requiresExplicitGrant, true, `${toolId} must require explicit grant`)
    assert.equal(TICKET_WORK_PERSON_TOOL_IDS.has(toolId), true, `${toolId} must be withheld in ticket.work`)
    const summaryLength = tool.summary.trim().length
    assert.ok(summaryLength >= 1 && summaryLength <= 80, `${toolId} summary length ${summaryLength} exceeds 80`)
    assert.equal(/\bexecutor/i.test(`${tool.label} ${tool.summary} ${tool.description}`), false,
      `${toolId} copy must not mention restricted runtime naming`)
  }

  for (const gatedMailId of ['mailbox_send', 'gmail_draft_send', 'm365_send', 'mail_calendar_rsvp']) {
    assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(gatedMailId), true, `${gatedMailId} must be approval-gated`)
  }
  for (const nonSendMailId of [
    'mailbox_organise',
    'mailbox_mark_read',
    'mailbox_compose',
    'm365_organise',
    'm365_compose',
    'm365_attachment_save',
    'mailbox_attachment_save',
    'mail_create_ticket',
    'mail_send_to_finance',
  ]) {
    assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(nonSendMailId), false,
      `${nonSendMailId} should not require structural send approval`)
  }
})

test('mail_create_ticket enforces Only you confirmation before creating a project ticket', async () => {
  let createdCount = 0
  const context = makeBridgeContext({
    project: {
      count: async ({ where }: { where: { id: string } }) => Number(where.id === PROJECT),
      findFirst: async () => ({
        id: PROJECT,
        organizationId: ORGANIZATION,
        teamId: TEAM,
        archivedAt: null,
        deletedAt: null,
      }),
    },
    projectMember: { count: async () => 1, findUnique: async () => ({ id: 'pm-1' }) },
    task: {
      create: async () => {
        createdCount += 1
        return { id: 'task-1' }
      },
    },
  })

  await assert.rejects(
    runMailCreateTicketTool(context, {
      source: 'gmail',
      accountId: ACCOUNT,
      threadId: 'thread-abc',
      projectId: PROJECT,
    }),
    new RegExp(CONFIRM_SHARED_PROJECT_ERROR),
  )
  assert.equal(createdCount, 0)
})

test('channels_inbox_unread and channels_mark_read scope strictly to selected team and pass schema validation', async () => {
  const queriedChannelWhere: unknown[] = []
  let currentTeamMember = true
  let devAllowed = true
  const buildBasis = [{ scopeType: DEV_SECTION_SCOPE, scopeId: TEAM }, { scopeType: 'user', scopeId: USER }]
  let ackInput: { threadIds: string[]; rootMessageIds: string[] } | null = null
  const fixture = {
    agentId: AGENT,
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION), teamId: TEAM },
    },
    channel: { id: CHANNEL, organizationId: parseOrganizationId(ORGANIZATION), owningTeamId: TEAM },
    consumedSources: createConsumedSourceSink(),
    prisma: {
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
      user: { findUnique: async () => ({ uoaSub: null }) },
      organizationMember: {
        findFirst: async () => ({ id: USER }),
        findUnique: async () => ({ role: 'member', deactivatedAt: null }),
      },
      teamMember: {
        findFirst: async () => currentTeamMember ? { teamId: TEAM } : null,
        findMany: async () => currentTeamMember ? [{ teamId: TEAM }] : [],
      },
      channelMember: { findMany: async () => [{ channelId: CHANNEL }] },
      guestSetup: { count: async () => 0 },
      teamSectionRule: { findMany: async () => [{ subject: USER, section: 'dev', allowed: devAllowed }] },
      projectMember: { findMany: async () => [] },
      knowledgeSpace: { findMany: async () => [] },
      agent: { findMany: async () => [] },
      channel: {
        findMany: async ({ where }: { where: Record<string, unknown> }) => {
          queriedChannelWhere.push(where)
          return [{
            id: CHANNEL,
            label: 'team-updates',
            type: 'standard',
            visibility: 'public',
            topic: null,
            project: null,
            threads: [{
              id: THREAD,
              updatedAt: new Date('2026-12-07T09:00:00.000Z'),
              messages: [{
                id: 'msg-latest',
                content: 'Weekly deploy finished',
                createdAt: new Date('2026-12-07T09:00:00.000Z'),
                deletedAt: null,
                role: 'assistant',
                basisScopes: buildBasis,
              }],
            }],
          }]
        },
      },
      messageThreadFollow: { findMany: async () => [] },
    },
    run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext

  const context = { ...fixture, actorContext: await prepareLocalFixtureActor(fixture.prisma, fixture.actorContext) }
  const unreadRes = await runChannelsInboxUnreadTool(context, {}, {
    loadRoomCountedThreadIds: async (_prisma, threadIds) => new Set(threadIds),
    loadThreadUnreadCounts: async () => new Map([[THREAD, 3]]),
    loadReplyUnreadCounts: async () => new Map(),
  })
  const parsed = ChannelsInboxUnreadResponseSchema.parse(JSON.parse(unreadRes.outputPreview))
  assert.equal(parsed.sharedUnreadTotal, 3)
  assert.equal(parsed.projectsUnreadTotal, 0)
  assert.ok(JSON.stringify(queriedChannelWhere[0]).includes(TEAM))
  assert.equal(parsed.shared[0]?.preview, 'Weekly deploy finished')
  for (const { scopeType, scopeId } of buildBasis) {
    assert.ok(context.consumedSources!.list().some(s => s.scopeType === scopeType && s.scopeId === scopeId))
  }
  devAllowed = false
  const denied = await runChannelsInboxUnreadTool(context, {}, {
    loadRoomCountedThreadIds: async (_prisma, threadIds) => new Set(threadIds),
    loadThreadUnreadCounts: async () => new Map([[THREAD, 3]]),
    loadReplyUnreadCounts: async () => new Map(),
  })
  assert.equal(ChannelsInboxUnreadResponseSchema.parse(JSON.parse(denied.outputPreview)).shared[0]?.preview, '')

  const markRes = await runChannelsMarkReadTool(context, { scope: 'shared' }, {
    loadRoomCountedThreadIds: async (_prisma, threadIds) => new Set(threadIds),
    acknowledgeUnreadCandidates: async (input) => {
      ackInput = { threadIds: input.threadIds, rootMessageIds: input.rootMessageIds }
      return 1
    },
  })
  assert.equal(markRes.toolName, 'channels_mark_read')
  assert.deepEqual(ackInput, { threadIds: [THREAD], rootMessageIds: [] })

  // A thread its room does not count (an agent DM's workspace) is not marked with the room.
  await runChannelsMarkReadTool(context, { scope: 'shared' }, {
    loadRoomCountedThreadIds: async () => new Set(),
    acknowledgeUnreadCandidates: async (input) => {
      ackInput = { threadIds: input.threadIds, rootMessageIds: input.rootMessageIds }
      return 0
    },
  })
  assert.deepEqual(ackInput, { threadIds: [], rootMessageIds: [] })

  // Someone no longer in the team is refused before any channel is read.
  const channelReadsBefore = queriedChannelWhere.length
  currentTeamMember = false
  await assert.rejects(() => runChannelsInboxUnreadTool(context, {}), /team access/)
  await assert.rejects(() => runChannelsMarkReadTool(context, { scope: 'shared' }), /team access/)
  assert.equal(channelReadsBefore, 4, 'each read and mark above read the channels once')
  assert.equal(queriedChannelWhere.length, channelReadsBefore)
})

test('buildMailboxRoutingBlock emits M365, bridges, Only you confirmation, and Channels guidance', () => {
  assert.equal(
    buildMailboxRoutingBlock({
      hasGoogleMailTools: false,
      hasConnectedMailboxTools: false,
      hasCalendarTools: false,
      hasDelegate: false,
    }),
    null,
  )

  const block = buildMailboxRoutingBlock({
    hasGoogleMailTools: true,
    hasConnectedMailboxTools: true,
    hasMicrosoftMailTools: true,
    hasM365ComposeTool: true,
    hasMailBridgeTools: true,
    hasChannelsInboxTools: true,
    hasCalendarTools: true,
    hasDelegate: false,
  })!
  assert.match(block, /m365_accounts_list/)
  assert.match(block, /m365_compose/)
  assert.match(block, /mail_create_ticket/)
  assert.match(block, /confirmSharedProject/)
  assert.match(block, /channels_inbox_unread/)
})
