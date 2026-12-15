import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ExecutorAccessChangeRequestSchema,
  ExecutorAccessChangeConfirmationSchema,
  ExecutorAccessViewResponseSchema,
  ExecutorAgentOperationGrantSchema,
  ExecutorAvailabilityCandidateSchema,
  ExecutorAvailabilityResponseSchema,
  ExecutorCapabilityDescriptorSchema,
  ExecutorCommandEnvelopeSchema,
  ExecutorDaemonChallengeResponseSchema,
  ExecutorDaemonClaimRequestSchema,
  ExecutorBrowserActArgumentsSchema,
  ExecutorConnectedBrowserActArgumentsSchema,
  ExecutorConnectedBrowserOpenArgumentsSchema,
  ExecutorBrowserObserveArgumentsSchema,
  ExecutorBrowserOpenArgumentsSchema,
  ExecutorCommandRunArgumentsSchema,
  ExecutorFileWriteArgumentsSchema,
  ExecutorWorkspacePromoteArgumentsSchema,
  ExecutorWorkspacePromotionPrepareRequestSchema,
  ExecutorWorkspacePromotionRecordResponseSchema,
  ExecutorPrivateAssignmentSchema,
  ExecutorRunLaunchRequestSchema,
  ExecutorRunLaunchResponseSchema,
  ExecutorScopeSchema,
  ExecutorWorkspaceReviewRecordResponseSchema,
} from '@nessie/executor-protocol/executor'
import { canonicalExecutorJson } from '@nessie/executor-protocol/executor-canonical'

const ids = {
  agent: '2c85024e-a05b-4c89-8adc-36448a51d121',
  binding: '2c85024e-a05b-4c89-8adc-36448a51d122',
  change: '2c85024e-a05b-4c89-8adc-36448a51d123',
  enrollment: '2c85024e-a05b-4c89-8adc-36448a51d124',
  executor: '2c85024e-a05b-4c89-8adc-36448a51d125',
  organization: '2c85024e-a05b-4c89-8adc-36448a51d126',
  project: '2c85024e-a05b-4c89-8adc-36448a51d127',
  run: '2c85024e-a05b-4c89-8adc-36448a51d128',
  task: '2c85024e-a05b-4c89-8adc-36448a51d130',
  user: '2c85024e-a05b-4c89-8adc-36448a51d129',
}

const timestamp = '2026-08-12T12:00:00.000Z'
const digest = `sha256:${'a'.repeat(64)}`

test('executor scopes allow only private, project, and organization', () => {
  assert.deepEqual(
    ExecutorScopeSchema.parse({
      kind: 'private',
      organizationId: ids.organization,
    }),
    { kind: 'private', organizationId: ids.organization },
  )
  assert.equal(
    ExecutorScopeSchema.safeParse({
      kind: 'team',
      organizationId: ids.organization,
    }).success,
    false,
  )
  assert.equal(
    ExecutorScopeSchema.safeParse({
      kind: 'project',
      organizationId: ids.organization,
    }).success,
    false,
  )
})

test('agents can use but cannot administer a private executor', () => {
  assert.deepEqual(
    ExecutorPrivateAssignmentSchema.parse({
      agentId: ids.agent,
      principalKind: 'agent',
      role: 'use',
    }),
    { agentId: ids.agent, principalKind: 'agent', role: 'use' },
  )
  assert.equal(
    ExecutorPrivateAssignmentSchema.safeParse({
      agentId: ids.agent,
      principalKind: 'agent',
      role: 'admin',
    }).success,
    false,
  )
  assert.equal(
    ExecutorPrivateAssignmentSchema.safeParse({
      principalKind: 'user',
      role: 'admin',
      userId: ids.user,
      extra: 'not-allowed',
    }).success,
    false,
  )
})

test('a descriptor carries workspace folder names only when the policy names them', () => {
  const base = {
    limits: { maxCommandRuntimeSeconds: 300, maxResultBytes: 10_000, maxSessions: 1 },
    localPolicyDigest: digest,
    operationKeys: ['file.list', 'file.read'],
    platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 15 },
    profiles: ['workspace_sandbox'],
    protocolVersion: 1,
    revision: 1,
    sandboxBackend: 'virtualization_framework',
    supervisor: 'desktop',
  }
  // Absent is what every descriptor signed before folders had names looks like,
  // and it must keep validating: the control plane refuses two different
  // policies at one revision, so synthesizing a name would break connect.
  assert.equal(ExecutorCapabilityDescriptorSchema.parse(base).workspaceFolders, undefined)
  assert.deepEqual(
    ExecutorCapabilityDescriptorSchema.parse({ ...base, workspaceFolders: ['nessie', 'notes'] })
      .workspaceFolders,
    ['nessie', 'notes'],
  )
  for (const workspaceFolders of [
    [],
    ['Nessie'],
    ['nessie', 'nessie'],
    ['.'],
    ['..'],
    ['con'],
    ['-lead'],
    ['trail-'],
    ['has/slash'],
    [''],
    ['a'.repeat(41)],
    Array.from({ length: 17 }, (_value, index) => `f${index}`),
  ]) {
    assert.equal(
      ExecutorCapabilityDescriptorSchema.safeParse({ ...base, workspaceFolders }).success,
      false,
      JSON.stringify(workspaceFolders),
    )
  }
  // The names change the signed policy, so they change its digest too — which is
  // what makes adding a folder a revision somebody reviews.
  assert.notEqual(
    canonicalExecutorJson(ExecutorCapabilityDescriptorSchema.parse(base)),
    canonicalExecutorJson(
      ExecutorCapabilityDescriptorSchema.parse({ ...base, workspaceFolders: ['nessie'] }),
    ),
  )
})

test('capability descriptors carry the host facts and known operations', () => {
  const descriptor = ExecutorCapabilityDescriptorSchema.parse({
    limits: {
      maxCommandRuntimeSeconds: 300,
      maxResultBytes: 10_000,
      maxSessions: 1,
    },
    localPolicyDigest: digest,
    operationKeys: ['file.list', 'file.read'],
    platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 15 },
    profiles: ['workspace_sandbox'],
    protocolVersion: 1,
    revision: 1,
    sandboxBackend: 'virtualization_framework',
    supervisor: 'desktop',
  })

  assert.equal(descriptor.revision, 1)
  assert.equal(
    ExecutorCapabilityDescriptorSchema.safeParse({
      ...descriptor,
      profiles: ['connected_browser'],
    }).success,
    true,
  )
  // A Linux host is now a first-class executor, so this is accepted where it
  // used to be refused.
  assert.equal(
    ExecutorCapabilityDescriptorSchema.safeParse({
      ...descriptor,
      platform: { architecture: 'x64', os: 'linux', osMajorVersion: 6 },
      sandboxBackend: 'firecracker',
      supervisor: 'service',
    }).success,
    true,
  )
  // The host facts are required: a descriptor from before the platform
  // contract widened cannot validate under it.
  const withoutHostFacts: Record<string, unknown> = { ...descriptor }
  delete withoutHostFacts.sandboxBackend
  delete withoutHostFacts.supervisor
  assert.equal(ExecutorCapabilityDescriptorSchema.safeParse(withoutHostFacts).success, false)
})

test('daemon challenge contracts accept exactly two base64url segments', () => {
  const challenge = `${'a'.repeat(80)}.${'b'.repeat(64)}`
  const response = ExecutorDaemonChallengeResponseSchema.parse({
    challenge,
    expiresAt: timestamp,
  })
  assert.equal(response.challenge, challenge)
  assert.equal(
    ExecutorDaemonClaimRequestSchema.safeParse({
      challenge,
      executorId: ids.executor,
      signature: 'c'.repeat(64),
    }).success,
    true,
  )
  assert.equal(
    ExecutorDaemonChallengeResponseSchema.safeParse({
      challenge: challenge.replace('.', ''),
      expiresAt: timestamp,
    }).success,
    false,
  )
  assert.equal(
    ExecutorDaemonChallengeResponseSchema.safeParse({
      challenge: `${challenge}.extra`,
      expiresAt: timestamp,
    }).success,
    false,
  )
})

test('operation grants are tied to one executor and one known operation', () => {
  assert.equal(
    ExecutorAgentOperationGrantSchema.safeParse({
      agentId: ids.agent,
      authorizationRevision: 2,
      executorId: ids.executor,
      operationKey: 'workspace.promote',
      state: 'allowed',
      updatedAt: timestamp,
    }).success,
    true,
  )
  assert.equal(
    ExecutorAgentOperationGrantSchema.safeParse({
      agentId: ids.agent,
      authorizationRevision: 2,
      executorId: ids.executor,
      operationKey: 'shell.run',
      state: 'allowed',
      updatedAt: timestamp,
    }).success,
    false,
  )
})

test('workspace write arguments are bounded for the COW backend', () => {
  assert.deepEqual(
    ExecutorFileWriteArgumentsSchema.parse({
      content: 'draft',
      createParents: true,
      path: 'notes/draft.txt',
    }),
    { content: 'draft', createParents: true, path: 'notes/draft.txt' },
  )
  assert.equal(
    ExecutorFileWriteArgumentsSchema.safeParse({
      content: 'x'.repeat(65_537),
      path: 'notes/draft.txt',
    }).success,
    false,
  )
})

test('browser arguments cannot smuggle a selector, script, or unapproved action', () => {
  assert.deepEqual(
    ExecutorBrowserOpenArgumentsSchema.parse({ url: 'https://app.example.test/guide' }),
    { url: 'https://app.example.test/guide' },
  )
  assert.equal(
    ExecutorBrowserOpenArgumentsSchema.safeParse({
      selector: 'button',
      url: 'https://app.example.test/guide',
    }).success,
    false,
  )
  assert.equal(ExecutorBrowserObserveArgumentsSchema.safeParse({}).success, true)
  assert.equal(ExecutorBrowserObserveArgumentsSchema.safeParse({ script: 'document.body' }).success, false)
  assert.equal(ExecutorBrowserActArgumentsSchema.safeParse({ action: 'click', nodeId: 3 }).success, true)
  assert.equal(ExecutorBrowserActArgumentsSchema.safeParse({ action: 'select', nodeId: 3, value: 'admin' }).success, false)
  assert.equal(ExecutorBrowserActArgumentsSchema.safeParse({ action: 'click', selector: 'button' }).success, false)
  assert.equal(ExecutorBrowserActArgumentsSchema.safeParse({ action: 'scroll', deltaY: 0 }).success, false)
})

test('connected browser arguments keep the same closed browser grammar', () => {
  assert.equal(ExecutorConnectedBrowserOpenArgumentsSchema.safeParse({
    tabId: 'chosen-by-agent',
    url: 'https://app.example.test/guide',
  }).success, false)
  assert.equal(ExecutorConnectedBrowserActArgumentsSchema.safeParse({
    action: 'click',
    nodeId: 3,
    selector: '#save',
  }).success, false)
})

test('command arguments are shell-free and remain under the COW workspace', () => {
  assert.deepEqual(
    ExecutorCommandRunArgumentsSchema.parse({
      args: ['build'],
      cwd: 'packages/runtime',
      program: 'pnpm',
    }),
    { args: ['build'], cwd: 'packages/runtime', program: 'pnpm' },
  )
  assert.equal(ExecutorCommandRunArgumentsSchema.safeParse({ args: [], program: 'sh' }).success, false)
  assert.equal(ExecutorCommandRunArgumentsSchema.safeParse({ args: ['-c', 'echo unsafe'], program: 'sh' }).success, false)
  assert.equal(ExecutorCommandRunArgumentsSchema.safeParse({ args: [], program: '/bin/sh' }).success, false)
  assert.equal(ExecutorCommandRunArgumentsSchema.safeParse({ args: [], cwd: '../outside', program: 'tool' }).success, false)
  assert.equal(ExecutorCommandRunArgumentsSchema.safeParse({ args: [], cwd: '/work', program: 'tool' }).success, false)
  assert.equal(ExecutorCommandRunArgumentsSchema.safeParse({ args: [], program: 'tool\u0000suffix' }).success, false)
})

test('availability candidates expose opaque handles rather than executor IDs', () => {
  const candidate = ExecutorAvailabilityCandidateSchema.parse({
    expiresAt: timestamp,
    handle: 'candidate_handle_which_is_deliberately_opaque',
    operationKeys: ['file.read'],
    readiness: 'ready',
    scopeKind: 'private',
  })

  assert.equal(candidate.scopeKind, 'private')
  assert.equal('executorId' in candidate, false)
})

test('availability responses separate opaque candidates from safe explanations', () => {
  const response = ExecutorAvailabilityResponseSchema.parse({
    candidates: [],
    explanations: [{ readiness: 'unavailable', reason: 'logical_tool_ungranted' }],
  })
  assert.deepEqual(response.candidates, [])
  assert.equal(response.explanations[0]?.reason, 'logical_tool_ungranted')
})

test('a direct executor run names an agent, opaque choice, and an exact operation bundle', () => {
  const request = ExecutorRunLaunchRequestSchema.parse({
    agentId: ids.agent,
    candidateHandle: 'candidate_handle_which_is_deliberately_opaque',
    content: 'Read nested/notes.txt and summarize the first paragraph.',
    operationKeys: ['file.read', 'workspace.review'],
  })
  const response = ExecutorRunLaunchResponseSchema.parse({
    bindings: [{
      bindingId: ids.binding,
      capabilityRevision: 1,
      fence: '1',
      operationKey: request.operationKeys[0],
      runId: ids.run,
    }, {
      bindingId: ids.executor,
      capabilityRevision: 1,
      fence: '2',
      operationKey: request.operationKeys[1],
      runId: ids.run,
    }],
    messageId: ids.user,
    runId: ids.run,
    taskId: ids.task,
  })
  assert.deepEqual(response.bindings.map((binding) => binding.operationKey), ['file.read', 'workspace.review'])
  assert.equal('executorId' in response.bindings[0]!, false)
  assert.equal(ExecutorRunLaunchRequestSchema.safeParse({ ...request, operationKeys: ['file.read', 'file.read'] }).success, false)
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['browser.open', 'browser.observe'],
    }).success,
    false,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['browser.open', 'browser.observe', 'sandbox.stop'],
    }).success,
    false,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['browser.open', 'browser.observe', 'browser.act', 'sandbox.stop'],
    }).success,
    true,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['browser.connected.open', 'browser.connected.observe', 'browser.connected.act', 'sandbox.stop'],
    }).success,
    true,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['coding.launch', 'coding.observe', 'workspace.review', 'sandbox.stop'],
    }).success,
    true,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['coding.launch', 'coding.observe', 'sandbox.stop'],
    }).success,
    false,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['browser.open', 'coding.launch', 'workspace.review', 'sandbox.stop'],
    }).success,
    false,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['command.run', 'workspace.review', 'sandbox.stop'],
    }).success,
    true,
  )
  assert.equal(
    ExecutorRunLaunchRequestSchema.safeParse({
      ...request,
      operationKeys: ['command.run', 'sandbox.stop'],
    }).success,
    false,
  )
})

test('command envelopes carry fences and digests rather than raw result data', () => {
  const envelope = ExecutorCommandEnvelopeSchema.parse({
    argumentDigest: digest,
    bindingFence: '4',
    bindingId: ids.binding,
    capabilityRevision: 3,
    commandId: ids.executor,
    expiresAt: timestamp,
    idempotencyKey: 'executor-command:2c85024e-a05b-4c89-8adc-36448a51d125',
    operationKey: 'file.read',
    payload: { pathHandle: 'workspace-file-1' },
  })

  assert.equal(envelope.bindingFence, '4')
  assert.equal(
    ExecutorCommandEnvelopeSchema.safeParse({
      ...envelope,
      rawTerminalOutput: 'secret',
    }).success,
    false,
  )
})

test('access confirmation requires an opaque change and confirmation token', () => {
  assert.equal(
    ExecutorAccessChangeConfirmationSchema.safeParse({
      accessChangeId: ids.change,
      confirmationToken: 'single_use_confirmation_token_for_access_change',
    }).success,
    true,
  )
  assert.equal(
    ExecutorAccessChangeConfirmationSchema.safeParse({
      accessChangeId: ids.change,
    }).success,
    false,
  )
})

test('descriptor activation is a structural access change and descriptor rows stay signature-free', () => {
  assert.deepEqual(
    ExecutorAccessChangeRequestSchema.parse({
      kind: 'descriptor_review',
      revision: 2,
      status: 'active',
    }),
    { kind: 'descriptor_review', revision: 2, status: 'active' },
  )
  assert.equal(
    ExecutorAccessViewResponseSchema.safeParse({
      canManage: true,
      descriptorRevisions: [{
        localPolicyDigest: digest,
        operationKeys: ['file.read'],
        profiles: ['workspace_sandbox'],
        reviewStatus: 'pending_review',
        revision: 2,
        signature: 'must never reach a browser',
      }],
      effectiveAccess: {
        organizationRole: 'owner',
        privateAssignment: 'admin',
        projectRole: null,
      },
      executorId: ids.executor,
    }).success,
    false,
  )
})

test('workspace review records allow only bounded, content-free changes', () => {
  assert.equal(ExecutorWorkspaceReviewRecordResponseSchema.safeParse({
    acknowledgedAt: '2026-08-12T12:00:00.000Z',
    changes: [{ byteCount: 4, kind: 'created', path: 'draft.txt' }],
    commandId: '00000000-0000-4000-8000-000000000001',
    manifestDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    runId: '00000000-0000-4000-8000-000000000002',
  }).success, true)
  assert.equal(ExecutorWorkspaceReviewRecordResponseSchema.safeParse({
    acknowledgedAt: '2026-08-12T12:00:00.000Z',
    changes: [{ byteCount: 4, content: 'raw draft', kind: 'created', path: 'draft.txt' }],
    commandId: '00000000-0000-4000-8000-000000000001',
    manifestDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    runId: '00000000-0000-4000-8000-000000000002',
  }).success, false)
})

test('workspace promotion is bound to a reviewed digest and never accepts raw draft content', () => {
  assert.equal(ExecutorWorkspacePromoteArgumentsSchema.safeParse({
    approvalDigest: digest,
    manifestDigest: digest,
    promotionId: ids.change,
  }).success, true)
  assert.equal(ExecutorWorkspacePromoteArgumentsSchema.safeParse({
    approvalDigest: digest,
    manifestDigest: digest,
    promotionId: ids.change,
    rawDraft: 'secret',
  }).success, false)
  assert.equal(ExecutorWorkspacePromotionPrepareRequestSchema.safeParse({
    reviewCommandId: ids.executor,
  }).success, true)
  assert.equal(ExecutorWorkspacePromotionRecordResponseSchema.safeParse({
    changeCount: 1,
    executorId: ids.executor,
    expiresAt: timestamp,
    manifestDigest: digest,
    promotionId: ids.change,
    requiresFreshVerification: true,
    runId: ids.run,
    status: 'pending',
  }).success, true)
})
