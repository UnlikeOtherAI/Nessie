import assert from 'node:assert/strict'
import test from 'node:test'

import {
  IntegrationPluginManifestSchema,
  ProductSurfaceSchema,
} from '../integration-plugin.js'
import {
  BuildMeProjectHandoffRequestSchema,
  DeepWaterAgentAccessResponseSchema,
  DeepWaterResearchRunRecordSchema,
  DeepTestReviewHandoffRequestSchema,
  DeepWaterResearchLaunchRequestSchema,
  IntegrationUiCardSchema,
  IntegratedProductResponseSchema,
  SetDeepWaterAgentAccessRequestSchema,
  SetProductTeamEnablementRequestSchema,
} from '../integrations.js'

test('IntegratedProductResponseSchema accepts active team enablement state', () => {
  const parsed = IntegratedProductResponseSchema.parse({
    id: '8f3a5a00-0e64-4d10-a517-0d0b69c1d101',
    accountLink: null,
    apiBaseUrl: null,
    authMode: 'oauth_mcp',
    capabilities: ['deep_research'],
    category: 'research',
    createdAt: '2026-07-08T12:00:00.000Z',
    defaultInstallState: 'native',
    healthDetail: null,
    healthStatus: 'setup_required',
    launchUrl: null,
    mcpCatalogEntryId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d601',
    mcpInstallation: {
      id: '8f3a5a00-0e64-4d10-a517-0d0b69c1d701',
      catalogEntryId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d601',
      createdAt: '2026-07-08T12:00:00.000Z',
      healthFailureCount: 0,
      healthLastCheckedAt: '2026-07-08T12:02:00.000Z',
      lastError: null,
      lifecycleState: 'active',
      scopeId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d501',
      scopeType: 'team',
      toolCount: 5,
      updatedAt: '2026-07-08T12:02:00.000Z',
    },
    name: 'Deep Water',
    pluginManifestRef: 'first-party/deep-water',
    setupHint: null,
    slug: 'deep-water',
    sortOrder: 10,
    summary: 'Deep research runs.',
    surfaces: [{
      type: 'documents_section',
      id: 'deep-water-research',
      label: 'Research',
      view: 'research-runs',
      requires: { teamEnabled: true },
    }],
    teamEnablement: {
      id: '8f3a5a00-0e64-4d10-a517-0d0b69c1d201',
      authority: 'nessie_projection',
      configuredByUserId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d301',
      createdAt: '2026-07-08T12:00:00.000Z',
      enabled: true,
      externalOrgId: 'uoa-org-1',
      externalTeamId: 'uoa-team-1',
      metadata: { authority: 'nessie_projection' },
      organizationId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d401',
      productSlug: 'deep-water',
      teamId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d501',
      updatedAt: '2026-07-08T12:00:00.000Z',
    },
    updatedAt: '2026-07-08T12:00:00.000Z',
  })

  assert.equal(parsed.teamEnablement?.enabled, true)
  assert.equal(parsed.teamEnablement?.authority, 'nessie_projection')
  assert.equal(parsed.teamEnablement?.externalTeamId, 'uoa-team-1')
  assert.equal(parsed.mcpInstallation?.lifecycleState, 'active')
  assert.equal(parsed.mcpInstallation?.toolCount, 5)
  assert.equal(parsed.surfaces[0]?.type, 'documents_section', 'the product carries its manifest surfaces')
  assert.equal('usageSummary' in parsed, false)
})

test('SetProductTeamEnablementRequestSchema requires a boolean enabled flag', () => {
  assert.deepEqual(SetProductTeamEnablementRequestSchema.parse({ enabled: false }), {
    enabled: false,
  })
  assert.equal(SetProductTeamEnablementRequestSchema.safeParse({ enabled: 'yes' }).success, false)
})

test('Deep Water agent access requires typed bundle targets and exact counts', () => {
  const response = DeepWaterAgentAccessResponseSchema.parse({
    configured: true,
    contractOutdated: false,
    personalAssistant: {
      agentId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d901',
      agentKind: 'personal_assistant',
      enabled: true,
      grantedToolCount: 6,
      name: 'Personal Assistant',
      revocableGrantCount: 6,
      requiredToolCount: 6,
      role: 'assistant',
    },
    requiredToolCount: 6,
    sharedAgents: [],
  })
  assert.equal(response.personalAssistant?.enabled, true)
  assert.equal(response.personalAssistant?.grantedToolCount, 6)

  assert.deepEqual(
    SetDeepWaterAgentAccessRequestSchema.parse({
      enabled: true,
      target: 'personal_assistant',
    }),
    {
      enabled: true,
      target: 'personal_assistant',
    },
  )
  assert.equal(
    SetDeepWaterAgentAccessRequestSchema.safeParse({
      enabled: true,
      target: 'agent',
    }).success,
    false,
  )
  assert.equal(
    SetDeepWaterAgentAccessRequestSchema.safeParse({
      enabled: true,
      extra: 'replace-policy',
      target: 'personal_assistant',
    }).success,
    false,
  )
})

test('DeepWaterResearchLaunchRequestSchema keeps launcher controls MCP-safe', () => {
  const parsed = DeepWaterResearchLaunchRequestSchema.parse({
    depth: 'deep',
    query: 'Map the commercial risks for EU geothermal projects.',
    searchQuality: 'premium',
    title: 'Geothermal risk map',
  })

  assert.equal(parsed.depth, 'deep')
  assert.equal(parsed.query, 'Map the commercial risks for EU geothermal projects.')
  assert.equal(parsed.outputTier, 'full')
  assert.equal(parsed.artifactDestination, 'knowledge_draft')
  assert.equal(parsed.searchQuality, 'premium')
  // A launch carries no title: the question is the whole ask and Deep Water
  // names its own report.
  assert.equal('title' in parsed, false)
  const withBudget = DeepWaterResearchLaunchRequestSchema.parse({
    budgetUsd: 100,
    depth: 'deep',
    query: 'x',
  })
  assert.equal('budgetUsd' in withBudget, false)
  assert.equal(
    DeepWaterResearchLaunchRequestSchema.safeParse({
      depth: 'uncapped',
      query: 'x',
    }).success,
    false,
  )
})

test('Deep Water chat cards can prefill the reviewed research launcher only', () => {
  const card = IntegrationUiCardSchema.parse({
    actions: [
      {
        label: 'Review research',
        preset: {
          depth: 'deep',
          outputLanguage: 'fr',
          query: 'Compare European geothermal funding models.',
          searchesPerPillar: 6,
          sections: 10,
        },
        type: 'open_deep_water_research_launcher',
        variant: 'primary',
      },
    ],
    kind: 'deep_research',
    productSlug: 'deep-water',
    status: 'idle',
    title: 'Geothermal funding research',
  })

  assert.equal(card.actions?.[0]?.type, 'open_deep_water_research_launcher')
  assert.equal(card.actions?.[0]?.preset?.outputLanguage, 'fr')
  assert.equal(card.actions?.[0]?.preset?.sections, 10)
  // Cards authored before titles were dropped still render: the preset schema
  // is strict, so rejecting their stored `title` would blank an old message.
  assert.equal(
    IntegrationUiCardSchema.safeParse({
      actions: [
        {
          label: 'Run again',
          preset: { depth: 'deep', query: 'x', title: 'Legacy card title' },
          type: 'open_deep_water_research_launcher',
        },
      ],
      kind: 'deep_research',
      productSlug: 'deep-water',
      status: 'idle',
      title: 'Legacy card',
    }).success,
    true,
  )
  assert.equal(
    IntegrationUiCardSchema.safeParse({
      actions: [{ label: 'Open launcher', type: 'open_deep_water_research_launcher' }],
      kind: 'integration',
      productSlug: 'deeptest',
      status: 'idle',
      title: 'Wrong product',
    }).success,
    false,
  )
})

test('DeepWaterResearchRunRecordSchema accepts durable Deep Water run projection', () => {
  const parsed = DeepWaterResearchRunRecordSchema.parse({
    id: '8f3a5a00-0e64-4d10-a517-0d0b69c1d801',
    artifactDestination: 'knowledge_draft',
    channelId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d802',
    completedAt: null,
    connectorId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d803',
    createdAt: '2026-07-10T10:30:00.000Z',
    depth: 'deep',
    externalRunId: null,
    knowledgePageId: null,
    messageId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d804',
    organizationId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d401',
    outputTier: 'full',
    productSlug: 'deep-water',
    queryPreview: 'Map geothermal project risks.',
    reportUrl: 'https://deepwater.example/reports/research-123',
    requestedAt: '2026-07-10T10:30:00.000Z',
    requestedByUserId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d301',
    searchQuality: 'premium',
    sourceCount: 18,
    status: 'completed',
    statusDetail: 'Report ready for review.',
    teamId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d501',
    threadId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d805',
    title: 'Geothermal risk map',
    updatedAt: '2026-07-10T10:30:00.000Z',
  })

  assert.equal(parsed.status, 'completed')
  assert.equal(parsed.productSlug, 'deep-water')
  assert.equal(parsed.depth, 'deep')
  // Ledger's report link opens only for Ledger's authenticated callers, so the
  // public record never carries one.
  assert.equal('reportUrl' in parsed, false)
  assert.equal(parsed.sourceCount, 18)
})

test('DeepTestReviewHandoffRequestSchema rejects target material fields', () => {
  const parsed = DeepTestReviewHandoffRequestSchema.parse({
    artifactPolicy: 'share_safe_report',
    depth: 'overnight',
    runner: 'local_mcp',
  })

  assert.equal(parsed.depth, 'overnight')
  assert.equal(parsed.artifactPolicy, 'share_safe_report')
  assert.equal(parsed.runner, 'local_mcp')
  assert.deepEqual(DeepTestReviewHandoffRequestSchema.parse({}), {
    artifactPolicy: 'share_safe_report',
    depth: 'standard',
    runner: 'local_mcp',
  })
  assert.equal(
    DeepTestReviewHandoffRequestSchema.safeParse({
      depth: 'deep',
      targetUrl: 'https://api.customer.example',
    }).success,
    false,
  )
  assert.equal(
    DeepTestReviewHandoffRequestSchema.safeParse({
      depth: 'deep',
      prompt: 'review this diff',
    }).success,
    false,
  )
})

test('ProductSurfaceSchema validates supported surfaces and gating', () => {
  const chat = ProductSurfaceSchema.parse({
    type: 'chat_assistant',
    channelKind: 'external_agent',
    productSlug: 'deepsignal',
    label: 'DeepSignal',
    requires: { capability: 'external_agent', linked: true },
  })
  assert.equal(chat.type, 'chat_assistant')
  assert.equal(chat.requires.linked, true)

  const docs = ProductSurfaceSchema.parse({
    type: 'documents_section',
    id: 'research',
    label: 'Research',
    view: 'deep-water-research',
    requires: { connectorActive: true },
  })
  assert.equal(docs.type === 'documents_section' ? docs.view : null, 'deep-water-research')

  // Unknown surface types, including removed rail pages, are rejected.
  assert.equal(
    ProductSurfaceSchema.safeParse({ type: 'sidebar_widget', id: 'x', label: 'X' }).success,
    false,
  )
  assert.equal(ProductSurfaceSchema.safeParse({ type: 'nav_page' }).success, false)
})

test('IntegrationPluginManifestSchema defaults surfaces to an empty array', () => {
  const manifest = {
    apiVersion: 'integrations.nessie.io/v1',
    kind: 'NessieIntegrationPlugin',
    manifestRef: 'first-party/test',
    productSlug: 'test',
    name: 'Test',
    version: '0.0.1',
    vendor: 'UnlikeOtherAI',
    install: [
      {
        mode: 'link_out',
        availability: 'both',
        label: 'Open',
        requiredForAgentUse: false,
        setup: 'Open the team.',
      },
    ],
    mcp: { catalogTemplate: null, toolBundleRef: null, tools: [] },
    ui: { pages: [], cards: [], controls: [] },
    artifacts: [],
    privacy: {
      dataBoundary: 'none',
      defaultImportPolicy: 'none',
      prohibitedByDefault: [],
    },
    usage: { ledger: 'none', connectorType: null, costFields: [] },
  }
  assert.deepEqual(IntegrationPluginManifestSchema.parse(manifest).surfaces, [])
  const withSurface = IntegrationPluginManifestSchema.parse({
    ...manifest,
    surfaces: [{
      type: 'chat_assistant',
      channelKind: 'external_agent',
      productSlug: 'test',
      label: 'Test assistant',
      requires: { linked: true },
    }],
  })
  assert.equal(withSurface.surfaces[0]?.type, 'chat_assistant')
})

test('BuildMeProjectHandoffRequestSchema rejects board sync payload fields', () => {
  const parsed = BuildMeProjectHandoffRequestSchema.parse({
    contextScope: 'active_team',
    intent: 'board_source_discovery',
  })

  assert.equal(parsed.contextScope, 'active_team')
  assert.equal(parsed.intent, 'board_source_discovery')
  assert.deepEqual(BuildMeProjectHandoffRequestSchema.parse({}), {
    contextScope: 'active_project',
    intent: 'project_definition',
  })
  assert.equal(
    BuildMeProjectHandoffRequestSchema.safeParse({
      boardId: 'buildme-board-1',
      intent: 'board_source_discovery',
    }).success,
    false,
  )
  assert.equal(
    BuildMeProjectHandoffRequestSchema.safeParse({
      columnMapping: { todo: 'Backlog' },
      intent: 'board_source_discovery',
    }).success,
    false,
  )
  assert.equal(
    BuildMeProjectHandoffRequestSchema.safeParse({
      intent: 'sync_now',
    }).success,
    false,
  )
})
