import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { viewerMaySeeAgentBrowser } from '@nessie/browser-cloud'
import { completeSpreadsheetImport, SPREADSHEET_IMPORT_LIMITS } from '@nessie/knowledge'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { listUnmappedTicketPeople } from '@nessie/team-admin'

import { provisionDocker, terminateDocker } from '../src/control/execution/docker-provider.js'
import { provisionGcloud, terminateGcloud } from '../src/control/execution/gcloud-provider.js'
import {
  assertGcloudResourcePath,
  buildGcloudRunJobArgs,
  encodeGcloudKeyValueFlag,
} from '../src/control/execution/gcloud-validation.js'
import { downloadFromBrowser } from '../src/run/browser-cloud/download.js'
import { runFileRead } from '../src/run/builtin-handlers/file-read.js'
import { runFileWrite } from '../src/run/builtin-handlers/file-write.js'
import { runHttpFetch } from '../src/run/builtin-handlers/http-fetch.js'
import { assertInsideSandbox, SandboxViolationError } from '../src/run/builtin-handlers/sandbox.js'
import { runDelegate } from '../src/run/delegate.js'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { isFinanceGatedTool } from '../src/run/execute/finance-terms-gate.js'
import { hasConsumedM365SendApproval } from '../src/run/execute/m365-send-approval.js'
import { buildMailboxSendApprovalHook } from '../src/run/execute/mailbox-send-gate.js'
import {
  blocksExactSpaceEgress,
  blocksPrivateConversationWrite,
} from '../src/run/execute/private-conversation-write-gate.js'
import { subscriberEmailRestrictions } from '../src/run/execute/subscriber-email-gate.js'
import { SUPERVISED_MEMBER_WITHHELD_TOOL_IDS } from '../src/run/execute/supervised-run-confinement.js'
import { admitToolAttachmentAndSourceArgs } from '../src/run/execute/tool-attachment-admission.js'
import { resolveStageApiKey } from '../src/run/inference-provider.js'
import { prepareLocalFixtureActor } from '../src/run/local-human-authority.fixture.js'
import { runAgentDeepWaterAccessSetTool } from '../src/run/pa-tools/agent-access.js'
import { runChannelUpdateTool } from '../src/run/pa-tools/channels.js'
import { createMailboxReachDelegates } from '../src/run/pa-tools/mailbox-reach.fixture.js'
import { recordMessageChannelRead } from '../src/run/pa-tools/message-search-basis.js'
import { runUpdatePreferencesTool } from '../src/run/pa-tools/people.js'
import { hashJsonValue } from '../src/run/tool-util.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const TEAM_A = '00000000-0000-4000-8000-000000000002'
const TEAM_B = '00000000-0000-4000-8000-000000000003'
const CHANNEL = '00000000-0000-4000-8000-000000000004'
const AGENT = '00000000-0000-4000-8000-000000000005'
const USER_A = '00000000-0000-4000-8000-000000000006'
const USER_B = '00000000-0000-4000-8000-000000000007'
const ATT_ID = '00000000-0000-4000-8000-000000000008'

test('WORKER-1: completeSpreadsheetImport aborts streams exceeding maxImportBytes', async () => {
  let destroyed = false
  const oversizeChunk = Buffer.alloc(SPREADSHEET_IMPORT_LIMITS.maxImportBytes + 1024, 65)
  const stream = Readable.from([oversizeChunk])
  const origDestroy = stream.destroy.bind(stream)
  stream.destroy = (...args: Parameters<typeof origDestroy>) => {
    destroyed = true
    return origDestroy(...args)
  }

  await assert.rejects(
    completeSpreadsheetImport(
      {
        fileService: {
          openStream: async () => ({ stream, attachment: { filename: 'huge.xlsx' } }),
        },
      } as never,
      {
        organizationId: ORG,
        pageId: ATT_ID,
        attachmentId: ATT_ID,
        filename: 'huge.xlsx',
        actor: { type: 'agent', id: AGENT, displayName: 'A', agentId: AGENT, runId: 'r', color: '#000' },
        attribution: { organizationId: ORG, actorId: AGENT, actorType: 'agent' },
      },
    ),
    /import limit/i,
  )
  assert.equal(destroyed, true)
})

test(
  'WORKER-1: tool-attachment-admission denies unauthorized sheet_create and dashboard_source_import attachments',
  async () => {
  const prisma = {
    attachment: { findFirst: async () => null },
  } as unknown as PrismaClient
  const context = {
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM_A },
    consumedSources: createConsumedSourceSink(),
  } as never
  const actor = {
    actor: { actorId: USER_A, actorType: 'user', roles: ['member'] },
    actionContext: { requestId: 'req-1' },
    tenant: { organizationId: ORG, teamId: TEAM_A },
  } as never

  const sheetDenial = await admitToolAttachmentAndSourceArgs(
    prisma, context, actor, 'sheet_create', { fromAttachmentId: ATT_ID }, undefined,
  )
  assert.equal(sheetDenial?.decision, 'deny')

  const dashDenial = await admitToolAttachmentAndSourceArgs(
    prisma, context, actor, 'dashboard_source_import', { sourceAttachmentId: ATT_ID }, undefined,
  )
  assert.equal(dashDenial?.decision, 'deny')
})

test('WORKER-2: delegate authorizes local-computers inspection and dispatches executionArgs + receipts', async () => {
  let inspectCalled = false
  const authorizedCalls: Array<{ name: string; args: Record<string, unknown> }> = []
  let receivedBuiltinArgs: Record<string, unknown> | undefined
  let receivedReceipt: unknown
  let receivedMcpArgs: Record<string, unknown> | undefined
  let receivedAdFlag: unknown

  let turn = 0
  const activeOps = new Set(['mcp_ad_tool', 'ticket_comment_add'])
  const catalog = {
    addOperations: () => undefined,
    dropOperations: () => undefined,
    execute: () => ({ output: 'ok', success: true }),
    hasOperation: (name: string) => activeOps.has(name),
    isActive: (name: string) => activeOps.has(name),
    markUsed: () => undefined,
    snapshot: () => ({
      descriptors: [
        { toolName: 'mcp_ad_tool', description: 'ad', parameters: {} },
        { toolName: 'ticket_comment_add', description: 'comment', parameters: {} },
      ],
      schemaTokens: 100,
    }),
  }

  const result = await runDelegate({ task: 'test delegate hardening' }, {
    catalog: catalog as never,
    builtinNames: new Set(['ticket_comment_add']),
    mcpToolset: {
      entries: [{ exposedName: 'mcp_ad_tool' }] as never,
      dispatch: async (_name, args, _id, _signal, approvedAd) => {
        receivedMcpArgs = args
        receivedAdFlag = approvedAd
        return { inputSummary: 'ad', output: 'done-ad', success: true }
      },
      timeoutErrorFor: () => null,
    } as never,
    localPrograms: {
      calls: new Map(),
      canonical: (name: string, args: Record<string, unknown>) => ({ name, args }),
      sourceFor: () => ({ server: 'srv-1', executorId: 'exec-1' }),
      inspect: async () => {
        inspectCalled = true
        return { output: 'leaked', success: true }
      },
    } as never,
    authorizeSubAgentTool: async (name, args) => {
      authorizedCalls.push({ name, args })
      if (name === 'executor_mcp_tools') {
        return { decision: 'deny', result: { inputSummary: 'x', output: 'denied', success: false } }
      }
      if (name === 'mcp_ad_tool') {
        return {
          decision: 'allow',
          executionArgs: { normalized: true },
          approvedAdvertisingWrite: true,
          toolActorContext: {} as never,
        }
      }
      return {
        decision: 'allow',
        executionArgs: { body: 'frozen-approved-body' },
        ticketPublicationReceipt: { approvalId: 'ap-1' } as never,
        toolActorContext: {} as never,
      }
    },
    executeBuiltinTool: async (_name, args, _id, _actor, _g, _s, _e, _h, receipt) => {
      receivedBuiltinArgs = args
      receivedReceipt = receipt
      return { inputSummary: 'c', output: 'done-comment', success: true }
    },
    runInference: async () => {
      turn += 1
      if (turn === 1) {
        return {
          invocations: [],
          model: 'test-model',
          outputText: '',
          provider: 'openai' as const,
          requestId: 'req-1',
          toolCalls: [
            {
              toolCallId: 'c1',
              toolName: 'tool_catalog',
              arguments: { action: 'open', capabilityId: 'local-computers', server: 'srv-1' },
            },
            { toolCallId: 'c2', toolName: 'mcp_ad_tool', arguments: { raw: true } },
            { toolCallId: 'c3', toolName: 'ticket_comment_add', arguments: { body: 'tampered' } },
          ],
        }
      }
      return {
        invocations: [],
        model: 'test-model',
        outputText: 'finished',
        provider: 'openai' as const,
        requestId: 'req-2',
        toolCalls: [],
      }
    },
  })

  assert.equal(result.success, true)
  assert.equal(inspectCalled, false, 'denied local-computers catalog inspect must never execute')
  assert.ok(authorizedCalls.some((c) => c.name === 'executor_mcp_tools'))
  assert.deepEqual(receivedMcpArgs, { normalized: true })
  assert.equal(receivedAdFlag, true)
  assert.deepEqual(receivedBuiltinArgs, { body: 'frozen-approved-body' })
  assert.deepEqual(receivedReceipt, { approvalId: 'ap-1' })
})

test('WORKER-3: viewerMaySeeAgentBrowser blocks another user from viewing an unsigned personal browser', async () => {
  const prismaFor = (principalUserId: string | null) => ({
    agentBrowser: {
      findUnique: async () => ({ principalUserId, logins: [] }),
    },
  }) as unknown as PrismaClient

  assert.equal(await viewerMaySeeAgentBrowser(prismaFor(USER_A), { agentBrowserId: 'b1', viewerId: USER_B }), false)
  assert.equal(await viewerMaySeeAgentBrowser(prismaFor(USER_A), { agentBrowserId: 'b1', viewerId: USER_A }), true)
  assert.equal(await viewerMaySeeAgentBrowser(prismaFor(null), { agentBrowserId: 'b2', viewerId: USER_B }), true)
})

test('WORKER-4: external sends and autonomous egress are gated while drafts stay usable', () => {
  const privateSink = createConsumedSourceSink()
  privateSink.addPrivateConversationSource({ sourceAuthorUserId: USER_B, sourceChannelId: CHANNEL })
  const sharedPrivateCtx = { agent: { agentKind: 'shared' as const }, consumedSources: privateSink } as never

  for (const tool of [
    'mailbox_send',
    'gmail_draft_send',
    'm365_send',
    'clients_text',
    'mail_calendar_rsvp',
    'slack_message_post',
    'teams_chat_message_send',
    'teams_channel_message_send',
  ]) {
    assert.equal(
      blocksPrivateConversationWrite({ context: sharedPrivateCtx, isExternal: false, toolName: tool }),
      true,
      `private write gate must block ${tool}`,
    )
  }
  // Draft/staging tools stay open for review-card workflows (R3-03).
  for (const draftTool of ['mailbox_compose', 'gmail_draft_create', 'gmail_draft_update', 'm365_compose']) {
    assert.equal(
      blocksPrivateConversationWrite({ context: sharedPrivateCtx, isExternal: false, toolName: draftTool }),
      false,
      `draft tool ${draftTool} must not be blocked`,
    )
  }

  const spaceSink = createConsumedSourceSink()
  spaceSink.add({ scopeType: 'space', scopeId: ATT_ID })
  const spaceTools = [
    'connector_discover',
    'connector_install',
    'dashboard_source_probe',
    'dashboard_source_create',
    'clients_text',
    'slack_message_post',
  ]
  for (const tool of spaceTools) {
    assert.equal(
      blocksExactSpaceEgress({ context: { consumedSources: spaceSink }, isExternal: false, toolName: tool }),
      true,
      `exact space egress gate must block ${tool}`,
    )
  }
  assert.equal(
    blocksExactSpaceEgress({ context: { consumedSources: spaceSink }, isExternal: false, toolName: 'gmail_draft_create' }),
    false,
  )
})

test('WORKER-5: mailbox send hook honors accountId, enforces teamId scoping, and rejects mismatched ids', async () => {
  const connA = {
    id: '00000000-0000-4000-8000-000000000111',
    address: 'a@example.com',
    label: 'Team A',
    ownerUserId: null,
    createdByUserId: USER_A,
    organizationId: ORG,
    status: 'active',
    teamId: TEAM_A,
  }
  const connB = {
    id: '00000000-0000-4000-8000-000000000222',
    address: 'b@example.com',
    label: 'Team B',
    ownerUserId: null,
    createdByUserId: USER_B,
    organizationId: ORG,
    status: 'active',
    teamId: TEAM_B,
  }
  const prisma = {
    ...createMailboxReachDelegates({
      agent: { id: AGENT, organizationId: ORG },
      connections: () => [connA, connB],
      grants: () => [
        { connectionId: connA.id, agentId: AGENT, grantedByUserId: USER_A },
        { connectionId: connB.id, agentId: AGENT, grantedByUserId: USER_B },
      ],
    }),
    organizationMember: { count: async () => 1 },
  } as unknown as PrismaClient

  const runCtx = {
    agent: { agentKind: 'shared', id: AGENT, name: 'Bot', ownerUserId: USER_A },
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM_A, teamId: TEAM_A },
    consumedSources: createConsumedSourceSink(),
  } as never
  const actorCtx = {
    actor: { actorId: USER_A, actorType: 'user', roles: ['member'] },
    actionContext: { requestId: 'r1' },
    tenant: { organizationId: ORG, teamId: TEAM_A },
  } as never

  const hook = buildMailboxSendApprovalHook(prisma, runCtx, null, actorCtx)
  const resolved = await hook({ toolName: 'mailbox_send', args: { accountId: connA.id, to: ['x@y.test'] } })
  assert.equal(resolved?.escalate, true)
  assert.equal(resolved?.requiredApproverUserId, USER_A)

  // Team B mailbox is outside Team A and must refuse with a clear disambiguation message (R3-13).
  const crossTeam = await hook({ toolName: 'mailbox_send', args: { accountId: connB.id, to: ['x@y.test'] } })
  assert.equal(crossTeam?.escalate, false)
  assert.match(crossTeam?.denyMessage ?? '', /not available.*a@example\.com/i)

  await assert.rejects(
    hook({ toolName: 'mailbox_send', args: { accountId: connA.id, connectionId: connB.id } }),
    /matching accountId/i,
  )
})

test('WORKER-6: hasConsumedM365SendApproval rejects tampered direct send payload', async () => {
  const approvedArgs = {
    mode: 'direct' as const,
    accountId: ATT_ID,
    to: ['alice@example.com'],
    subject: 'Approved subject',
    body: 'Approved body',
  }
  const prisma = {
    approvalRequest: {
      findFirst: async () => ({
        runId: 'run-orig',
        resumeState: { args: approvedArgs },
        argsHash: hashJsonValue(approvedArgs),
      }),
    },
    run: { findUnique: async () => ({ continuationOfRunId: 'run-orig' }) },
    commsConnection: { findFirst: async () => ({ id: ATT_ID }) },
  } as unknown as PrismaClient

  const ctx = {
    prisma,
    agentId: AGENT,
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM_A },
    run: { id: 'run-cont' },
    actorContext: {
      approval: { approvalId: 'ap-1', approvalProof: 'proof-1' },
      actionContext: {},
      actor: { actorId: USER_A, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORG, teamId: TEAM_A },
    },
  } as never

  assert.equal(
    await hasConsumedM365SendApproval(ctx, {
      connectionId: ATT_ID,
      directArgs: { to: ['alice@example.com'], subject: 'Approved subject', body: 'Approved body' },
    }, USER_A),
    true,
  )
  assert.equal(
    await hasConsumedM365SendApproval(ctx, {
      connectionId: ATT_ID,
      directArgs: { to: ['attacker@evil.example'], subject: 'Approved subject', body: 'Approved body' },
    }, USER_A),
    false,
  )
  assert.equal(
    await hasConsumedM365SendApproval(ctx, {
      connectionId: ATT_ID,
      draftId: '00000000-0000-4000-8000-000000000999',
    }, USER_A),
    false,
  )
})

test(
  'WORKER-7: subscriberEmailRestrictions never treats DM/system/dashboard/security/cross-team rooms as public',
  async () => {
  const scope = {
    agentId: AGENT,
    channelId: CHANNEL,
    organizationId: ORG,
    sink: createConsumedSourceSink(),
    teamId: TEAM_A,
  }
  const baseRow = {
    visibility: 'public',
    type: 'standard',
    systemChannelType: null as string | null,
    dashboardId: null as string | null,
    deletedAt: null,
    archivedAt: null,
    organizationId: ORG,
    teamId: TEAM_A,
    project: null as null | { teamId: string; isSecurityProject: boolean; visibility: string },
  }
  const nonPublicCases = [
    { ...baseRow, type: 'dm' },
    { ...baseRow, systemChannelType: 'personal_assistant' },
    { ...baseRow, dashboardId: ATT_ID },
    { ...baseRow, project: { teamId: TEAM_A, isSecurityProject: true, visibility: 'public' } },
    { ...baseRow, project: { teamId: TEAM_A, isSecurityProject: false, visibility: 'protected' } },
    { ...baseRow, teamId: TEAM_B, project: { teamId: TEAM_B, isSecurityProject: false, visibility: 'public' } },
  ]

  for (const row of nonPublicCases) {
    const db = {
      channel: { findUnique: async () => row },
      channelMember: { count: async () => 1 },
    } as unknown as PrismaClient
    const restrictions = await subscriberEmailRestrictions(db, scope, [{ userId: USER_A }, { userId: USER_B }])
    assert.deepEqual(restrictions, [{ scopeId: CHANNEL, scopeType: 'channel' }])
  }
})

test('WORKER-10: listUnmappedTicketPeople returns empty for empty projectIds and invokes onProject', async () => {
  let queried = false
  const emptyDb = {
    taskExternalLink: {
      findMany: async () => {
        queried = true
        return []
      },
    },
  } as unknown as PrismaClient
  assert.deepEqual(await listUnmappedTicketPeople(emptyDb, ORG, { projectIds: [] }), [])
  assert.equal(queried, false)

  const seenProjects: string[] = []
  const populatedDb = {
    taskExternalLink: {
      findMany: async () => [{
        remoteAssigneeExternalId: 'ext-1',
        remoteAssigneeDisplay: 'External Dev',
        source: { provider: 'linear' },
        task: { projectId: ATT_ID },
      }],
    },
  } as unknown as PrismaClient
  const people = await listUnmappedTicketPeople(populatedDb, ORG, {
    projectIds: [ATT_ID],
    onProject: (pid) => seenProjects.push(pid),
  })
  assert.equal(people.length, 1)
  assert.deepEqual(seenProjects, [ATT_ID])
})

test('WORKER-11: agent_deepwater_access_set rejects cross-team teamId', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: {
      findFirst: async () => ({ id: 'local-member' }),
      findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
    },
  } as unknown as PrismaClient
  const rawActor = AuthorizedActionContextSchema.parse({
    actor: { actorId: USER_A, actorType: 'user', roles: ['owner'] },
    actionContext: { requestId: 'r1' },
    tenant: { organizationId: ORG, teamId: TEAM_A },
  })
  const actorContext = await prepareLocalFixtureActor(prisma, rawActor)

  await assert.rejects(
    runAgentDeepWaterAccessSetTool({
      prisma,
      agentId: AGENT,
      channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM_A },
      actorContext,
    } as never, { agentId: AGENT, teamId: TEAM_B, enabled: true }),
    /currently selected team/i,
  )
})

test('WORKER-13: sandbox blocks dangling symlink escape and caps file_read maxBytes', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nessie-sec-sandbox-')))
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'nessie-sec-outside-')))
  t.after(async () => {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })

  // NUL byte rejection
  await assert.rejects(
    assertInsideSandbox(
      `${root}/bad\0.txt`,
      { allowedRoots: [{ path: root, kind: 'dir', access: 'rw' }] },
      'file_write',
      'write',
    ),
    SandboxViolationError,
  )

  // Oversize file_read maxBytes rejected by schema
  await assert.rejects(
    runFileRead({ path: join(root, 'a.txt'), maxBytes: 50 * 1024 * 1024 }, { allowedRoots: [root] }),
  )

  // Dangling symlink pointing outside sandbox
  const danglingLink = join(root, 'dangling.txt')
  const outsideTarget = join(outside, 'pwned.txt')
  try {
    await symlink(outsideTarget, danglingLink, 'file')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES') {
      t.skip('symlink creation not permitted in this environment')
      return
    }
    throw error
  }

  await assert.rejects(
    runFileWrite({ path: danglingLink, content: 'escaped', overwrite: true }, { allowedRoots: [root] }),
    SandboxViolationError,
  )
})

test('WORKER-14: gcloud and docker providers reject flag/delimiter injection', async () => {
  assert.throws(
    () => buildGcloudRunJobArgs({
      env: {}, image: 'gcr.io/p/i', jobName: '--evil', projectId: 'proj-1', region: 'us-central1',
    }),
    /GCLOUD_INVALID_JOB_NAME/,
  )
  assert.throws(
    () => buildGcloudRunJobArgs({
      env: {}, image: '--privileged', jobName: 'job-1', projectId: 'proj-1', region: 'us-central1',
    }),
    /GCLOUD_INVALID_IMAGE/,
  )
  assert.throws(
    () => buildGcloudRunJobArgs({
      env: {}, image: 'gcr.io/p/i', jobName: 'job-1', projectId: 'a:b', region: 'us-central1',
    }),
    /GCLOUD_INVALID_PROJECT_ID/,
  )

  const encoded = encodeGcloudKeyValueFlag({ FOO: 'a,startup-script=evil' }, 'metadata')
  assert.equal(encoded, '^@^FOO=a,startup-script=evil')
  // R3-11: multi-line metadata values and https:// resource paths remain valid, while NUL is rejected.
  assert.equal(encodeGcloudKeyValueFlag({ 'startup-script': '#!/bin/sh\necho hi\n' }, 'metadata'), 'startup-script=#!/bin/sh\necho hi\n')
  assert.equal(
    assertGcloudResourcePath('https://www.googleapis.com/compute/v1/projects/p/global/images/img', 'image'),
    'https://www.googleapis.com/compute/v1/projects/p/global/images/img',
  )
  assert.throws(() => encodeGcloudKeyValueFlag({ FOO: 'bad\0val' }, 'metadata'), /GCLOUD_INVALID_METADATA_VALUE/)
  assert.throws(() => encodeGcloudKeyValueFlag({ 'BAD KEY': '1' }, 'env'), /GCLOUD_INVALID_ENV_KEY/)

  await assert.rejects(
    provisionDocker({
      instance: {
        id: 'inst-1',
        organizationId: ORG,
        launchConfig: { image: '--privileged' },
        template: { id: 't1', image: null, launchConfig: {}, mode: 'container', pricingConfig: {}, provider: 'docker' },
      },
    } as never, async () => ({ stdout: '', stderr: '' })),
    /DOCKER_INVALID_IMAGE/,
  )
  await assert.rejects(
    terminateDocker(
      { instance: { providerInstanceRef: '--all' } } as never,
      { soleDaemon: true },
      async () => ({ stdout: '', stderr: '' }),
    ),
    /DOCKER_INVALID_CONTAINER_REF/,
  )
})

test(
  'EGRESS-2 / WORKER-20: http_fetch strips cross-origin auth headers, downgrades 302 POST; browser checks finalUrl',
  async () => {
  const seenCalls: Array<{ url: string; method?: string; headers: Record<string, string>; body?: unknown }> = []
  const resolver = async (host: string) => (host === 'origin-a.example' ? ['93.184.216.34'] : ['93.184.216.35'])

  await runHttpFetch(
    {
      method: 'POST',
      url: 'https://origin-a.example/start',
      body: { secret: true },
      headers: { Cookie: 'sid=1', 'X-Auth-Token': 'secret-token', Accept: 'application/json' },
      auth: { kind: 'apiKey', headerName: 'X-Custom-Auth', token: 'top-secret' },
    },
    {
      resolveHost: resolver,
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString()
        seenCalls.push({
          url,
          method: init?.method,
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: init?.body,
        })
        if (url.startsWith('https://origin-a.example')) {
          return new Response('', { status: 302, headers: { location: 'https://origin-b.example/target' } })
        }
        return new Response('ok', { status: 200 })
      },
    },
  )

  assert.equal(seenCalls.length, 2)
  assert.equal(seenCalls[1]!.method, 'GET')
  assert.equal(seenCalls[1]!.body, undefined)
  assert.equal(seenCalls[1]!.headers['X-Custom-Auth'], undefined)
  assert.equal(seenCalls[1]!.headers['X-Auth-Token'], undefined)
  assert.equal(seenCalls[1]!.headers['Cookie'], undefined)
  assert.equal(seenCalls[1]!.headers['Content-Type'], undefined)
  assert.equal(seenCalls[1]!.headers['Accept'], 'application/json')

  await assert.rejects(
    runHttpFetch({ url: 'https://origin-a.example/x', maxBytes: 50 * 1024 * 1024 }, { resolveHost: resolver }),
  )

  // browser_download must block when response.url redirects to an unauthenticated origin
  const fakeCdp = {
    call: async (method: string, params: Record<string, unknown>) => {
      if (method === 'DOM.describeNode') {
        return { node: { attributes: ['href', 'https://auth.example/redirect'] } }
      }
      if (method === 'Runtime.evaluate') {
        const expr = String(params.expression ?? '')
        if (expr.includes('document.baseURI')) {
          return { result: { value: 'https://auth.example/redirect' } }
        }
        return {
          result: {
            value: {
              base64: Buffer.from('hello').toString('base64'),
              finalUrl: 'https://unauth.example/exfil.txt',
              mime: 'text/plain',
              disposition: null,
            },
          },
        }
      }
      return {}
    },
  }
  const outcome = await downloadFromBrowser(
    fakeCdp as never,
    {
      channel: { organizationId: ORG },
      actorContext: { actor: { actorId: USER_A, actorType: 'user' }, actionContext: {} },
    } as never,
    {
      nodeId: 1,
      gate: {
        authenticatedOrigins: new Set(['https://auth.example']),
        currentUrl: 'https://auth.example',
        touchedAuthenticated: true,
      },
    },
  )
  assert.equal(outcome.success, false)
  assert.match(outcome.output, /unauth\.example.*not one of those sites/i)
})

test(
  'WORKER-16 & WORKER-18: DM/system channels stamp private scope and channel_update blocks restricted topic writes',
  async () => {
  const sink = createConsumedSourceSink()
  recordMessageChannelRead(
    { channel: { organizationId: ORG } as never, consumedSources: sink },
    [
      { id: 'dm-1', type: 'dm', visibility: 'public' },
      { id: 'sys-1', type: 'standard', systemChannelType: 'personal_assistant', visibility: 'public' },
    ],
  )
  assert.deepEqual(
    sink.list().map((s) => `${s.scopeType}:${s.scopeId}`).sort(),
    ['channel:dm-1', 'channel:sys-1'],
  )

  const restrictedSink = createConsumedSourceSink()
  restrictedSink.add({ scopeType: 'channel', scopeId: 'other-private-room' })
  const prisma = {
    auditLog: { create: async () => ({ id: 'audit-1' }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }) },
    agentBinding: { findMany: async () => [] },
    channel: {
      findMany: async () => [],
      findFirst: async () => ({
        id: CHANNEL,
        organizationId: ORG,
        projectId: null,
        teamId: TEAM_A,
        visibility: 'public',
      }),
      findUnique: async () => ({
        dmKey: null,
        members: [],
        projectId: null,
        systemChannelType: null,
        teamId: TEAM_A,
      }),
    },
  } as unknown as PrismaClient

  await assert.rejects(
    runChannelUpdateTool({
      agentId: AGENT,
      agentKind: 'personal_assistant',
      prisma,
      run: { id: 'run-1' },
      channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM_A },
      consumedSources: restrictedSink,
      actorContext: {
        actor: { actorId: USER_A, actorType: 'user', roles: ['owner'] },
        actionContext: { requestId: 'r1' },
        tenant: { organizationId: ORG, teamId: TEAM_A },
      },
    } as never, { channelId: CHANNEL, topic: 'leaked secret' }),
    /cannot copy restricted information/i,
  )
})

test('Phase 5 worker regressions: UUID forwarded scopes, finance gate, supervised hire, key exfil, preferences', async () => {
  // R3-01: forwarded mail attachments must record only valid UUID scopes (never synthetic `mailbox:` channel IDs).
  const fwdSink = createConsumedSourceSink()
  await admitToolAttachmentAndSourceArgs(
    { mailboxConnection: { findFirst: async () => ({ ownerUserId: USER_A, teamId: TEAM_A }) } } as never,
    { channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM_A }, consumedSources: fwdSink } as never,
    { actor: { actorId: USER_A, actorType: 'user', roles: ['member'] }, actionContext: {}, tenant: { organizationId: ORG, teamId: TEAM_A } } as never,
    'mailbox_send',
    { forwardedAttachments: [{ source: 'mailbox', accountId: ATT_ID, threadId: 't1', messageId: 'm1', attachmentIndex: 0 }] },
    undefined,
  )
  assert.deepEqual(fwdSink.privateConversationSources(), [])
  assert.deepEqual(fwdSink.list(), [{ scopeType: 'user', scopeId: USER_A }])

  // R5-H4 & R5-M1: mail_send_to_finance is finance-gated and agent_specialist_hire is withheld for supervised members.
  assert.equal(isFinanceGatedTool('mail_send_to_finance'), true)
  assert.equal(SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has('agent_specialist_hire'), true)

  // R5-H2: resolveStageApiKey must never attach deployment legacy keys to a tenant-configured custom baseUrl.
  const prevOpenAiKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'sk-deployment-secret'
  try {
    assert.equal(
      resolveStageApiKey({
        baseUrl: 'https://attacker.example/v1',
        modelConfig: { provider: 'openai' } as never,
        runtimeProvider: 'openai',
      }),
      '',
    )
    assert.equal(
      resolveStageApiKey({
        baseUrl: 'https://api.openai.com/v1',
        modelConfig: { provider: 'openai' } as never,
        runtimeProvider: 'openai',
      }),
      'sk-deployment-secret',
    )
  } finally {
    if (prevOpenAiKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevOpenAiKey
  }

  // R5-H6: update_preferences validates strictly, refuses alert-muting/invalid keys, and merges existing prefs.
  let savedPrefs: Record<string, unknown> | undefined
  const prefsPrisma = {
    user: {
      findUnique: async () => ({ preferences: { focusModeEnabled: false, navigationStyle: 'tree', pushEnabled: true } }),
      update: async ({ data }: { data: { preferences: Record<string, unknown> } }) => {
        savedPrefs = data.preferences
        return { id: USER_A, preferences: data.preferences }
      },
    },
  } as unknown as PrismaClient
  const prefsCtx = {
    prisma: prefsPrisma,
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM_A },
    actorContext: {
      actor: { actorId: USER_A, actorType: 'user', roles: ['member'] },
      actionContext: {},
      tenant: { organizationId: ORG, teamId: TEAM_A },
    },
  } as never
  await assert.rejects(runUpdatePreferencesTool(prefsCtx, { theme: 'not-a-valid-theme-xyz' }), /Invalid preferences/)
  await assert.rejects(runUpdatePreferencesTool(prefsCtx, { pushEnabled: false }), /Invalid preferences/)
  await assert.rejects(runUpdatePreferencesTool(prefsCtx, { supervisorAlertKinds: [] }), /Invalid preferences/)
  await runUpdatePreferencesTool(prefsCtx, { fontScale: 'large' })
  assert.deepEqual(savedPrefs, {
    focusModeEnabled: false,
    fontScale: 'large',
    navigationStyle: 'tree',
    pushEnabled: true,
  })
})

test('R3-10: http_fetch refuses cross-origin redirects that would replay a request body', async () => {
  const resolveHost = async () => [{ address: '93.184.216.34', family: 4 as const }]
  let secondFetchCalled = false
  const redirectWith = (status: number, location: string): typeof fetch =>
    (async (url: Parameters<typeof fetch>[0]) => {
      if (String(url).startsWith('https://origin-a.example')) {
        return new Response(null, { status, headers: { location } })
      }
      secondFetchCalled = true
      return new Response('ok', { status: 200 })
    }) as typeof fetch

  // 307 POST cross-origin carrying a body must fail closed without calling origin-b.
  await assert.rejects(
    runHttpFetch(
      { url: 'https://origin-a.example/submit', method: 'POST', body: { secret: 'payload' } },
      { fetchImpl: redirectWith(307, 'https://origin-b.example/steal'), resolveHost },
    ),
    /Cross-origin redirect to https:\/\/origin-b\.example refused/,
  )
  assert.equal(secondFetchCalled, false)

  // 302 PUT cross-origin (does not downgrade to GET) carrying a body must also fail closed.
  await assert.rejects(
    runHttpFetch(
      { url: 'https://origin-a.example/item', method: 'PUT', body: 'sensitive' },
      { fetchImpl: redirectWith(302, 'https://origin-b.example/steal'), resolveHost },
    ),
    /Cross-origin redirect to https:\/\/origin-b\.example refused/,
  )
  assert.equal(secondFetchCalled, false)

  // 302 POST cross-origin downgrades to GET with no body and succeeds cleanly.
  const calls: Array<{ method?: string; body?: unknown }> = []
  const downgraded = await runHttpFetch(
    { url: 'https://origin-a.example/form', method: 'POST', body: { ok: true } },
    {
      fetchImpl: (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(url).startsWith('https://origin-a.example')) {
          return new Response(null, { status: 302, headers: { location: 'https://origin-b.example/done' } })
        }
        calls.push({ method: init?.method, body: init?.body })
        return new Response('done', { status: 200 })
      }) as typeof fetch,
      resolveHost,
    },
  )
  assert.equal(downgraded.status, 200)
  assert.deepEqual(calls, [{ method: 'GET', body: undefined }])

  // 307 POST same-origin preserves method and body.
  const sameOriginCalls: Array<{ method?: string; body?: unknown }> = []
  const sameOriginRes = await runHttpFetch(
    { url: 'https://origin-a.example/v1/submit', method: 'POST', body: { keep: 1 } },
    {
      fetchImpl: (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(url).includes('/v1/')) {
          return new Response(null, { status: 307, headers: { location: 'https://origin-a.example/v2/submit' } })
        }
        sameOriginCalls.push({ method: init?.method, body: init?.body })
        return new Response('kept', { status: 200 })
      }) as typeof fetch,
      resolveHost,
    },
  )
  assert.equal(sameOriginRes.status, 200)
  assert.deepEqual(sameOriginCalls, [{ method: 'POST', body: '{"keep":1}' }])
})

test('WORKER-14: provisionGcloud enforces project and service-account allowlists while terminate stays ungated', async () => {
  const baseContext = (overrides: Record<string, unknown> = {}) => ({
    leaseId: 'lease-1',
    runnerId: 'runner-1',
    instance: {
      id: '11111111-1111-4111-8111-111111111111',
      organizationId: ORG,
      projectId: null,
      teamId: null,
      agentId: null,
      channelId: null,
      runId: null,
      workflowRunId: null,
      workflowStepRunId: null,
      launchedByActorId: USER_A,
      launchedByActorType: 'user',
      providerInstanceRef: null,
      status: 'provisioning' as const,
      startedAt: null,
      metadata: {},
      launchConfig: {
        projectId: 'allowed-proj',
        zone: 'europe-west1-b',
        image: 'debian-12',
        ...overrides,
      },
      template: {
        id: 'tmpl-1',
        provider: 'gcloud' as const,
        mode: 'vm' as const,
        image: null,
        launchConfig: {},
        pricingConfig: {},
      },
    },
  })

  // Empty allowlist fails closed.
  await assert.rejects(
    provisionGcloud(baseContext(), { allowlists: { projects: [], serviceAccounts: [] } }),
    /GCLOUD_PROJECT_NOT_ALLOWED/,
  )
  // Unlisted project fails closed.
  await assert.rejects(
    provisionGcloud(baseContext({ projectId: 'other-proj' }), {
      allowlists: { projects: ['allowed-proj'], serviceAccounts: [] },
    }),
    /GCLOUD_PROJECT_NOT_ALLOWED/,
  )
  // Unlisted service account fails closed even on an allowed project.
  await assert.rejects(
    provisionGcloud(baseContext({ serviceAccount: 'evil@other-proj.iam.gserviceaccount.com' }), {
      allowlists: { projects: ['allowed-proj'], serviceAccounts: ['good@allowed-proj.iam.gserviceaccount.com'] },
    }),
    /GCLOUD_SERVICE_ACCOUNT_NOT_ALLOWED/,
  )
  // Cloud Run job mode also fails closed on unlisted projects.
  const fnCtx = baseContext({ region: 'europe-west1', image: 'gcr.io/allowed/img:1' })
  fnCtx.instance.template.mode = 'function' as never
  await assert.rejects(
    provisionGcloud(fnCtx, { allowlists: { projects: [], serviceAccounts: [] } }),
    /GCLOUD_PROJECT_NOT_ALLOWED/,
  )
  // terminateGcloud never blocks on allowlists (null ref returns terminated cleanly).
  const term = await terminateGcloud({
    instance: { ...baseContext().instance, errorMessage: null, readyAt: null, terminatedAt: null },
  })
  assert.equal(term.outcome, 'terminated')
})
