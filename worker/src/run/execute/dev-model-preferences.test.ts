import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import {
  aggregateCatalogModels,
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  DEV_MODEL_CATALOG_SETTING_KEY,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  type StoredDevModelCatalog,
  type StoredDevModelPreferences,
} from '@nessie/schemas/dev-model-preferences'

import { resolveAgentTools } from '../tool-policy.js'
import {
  loadDevModelPreferencesPrompt,
  shouldInjectDevModelPreferences,
} from './dev-model-preferences.js'
import { buildModelPrompt } from './prompt.js'
import { makeContext } from './prompt.fixture.js'

const baseContext = {
  agentKind: 'shared' as string,
  ticketWorkRun: true,
  resolvedToolIds: new Set<string>(),
  isHandoffTurn: false,
  clientsReply: false,
  confined: false,
  emailTriggerReply: false,
  sentryTriage: false,
}

test('shouldInjectDevModelPreferences gates on ticket work with dev_thread_start resolved (real tool policy)', () => {
  const allEnabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((d) => d.id))

  // Dev agent with `{}` policy doing ticket work -> table injected!
  const emptyPolicyTools = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, {}, null, 'shared').allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, ticketWorkRun: true, resolvedToolIds: emptyPolicyTools }),
    true,
  )

  // Dev agent with `null` policy doing ticket work -> table injected!
  const nullPolicyTools = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'shared').allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, ticketWorkRun: true, resolvedToolIds: nullPolicyTools }),
    true,
  )

  // Same agent with `dev_thread_start: false` -> no table!
  const deniedLaunchTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_thread_start: false }, null, 'shared',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, ticketWorkRun: true, resolvedToolIds: deniedLaunchTools }),
    false,
  )

  // Non-ticket run -> no table even when dev_thread_start is in resolvedToolIds!
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, ticketWorkRun: false, resolvedToolIds: emptyPolicyTools }),
    false,
  )

  // `{ dev_machines: true }`-only and readiness-only (without dev_thread_start or non-ticket) -> no table!
  const devMachinesOnlyTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_machines: true, dev_thread_start: false }, null, 'shared',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, ticketWorkRun: true, resolvedToolIds: devMachinesOnlyTools }),
    false,
  )
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, ticketWorkRun: false, resolvedToolIds: devMachinesOnlyTools }),
    false,
  )
  const readinessOnlyTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_t3_readiness: true, dev_thread_start: false }, null, 'shared',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, ticketWorkRun: true, resolvedToolIds: readinessOnlyTools }),
    false,
  )

  // Personal Assistant -> NEVER injected, even on ticket work or with dev_thread_start.
  const paTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'personal_assistant',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      agentKind: 'personal_assistant',
      ticketWorkRun: true,
      resolvedToolIds: new Set([...paTools, 'dev_thread_start']),
    }),
    false,
  )

  // Confined / client reply / handoff / email / sentry runs: excluded even on ticket work with dev_thread_start.
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, resolvedToolIds: emptyPolicyTools, confined: true }),
    false,
  )
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, resolvedToolIds: emptyPolicyTools, clientsReply: true }),
    false,
  )
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, resolvedToolIds: emptyPolicyTools, isHandoffTurn: true }),
    false,
  )
})

test('loadDevModelPreferencesPrompt enforces team scope, preview parity, and corruption resilience', async () => {
  const orgId = '00000000-0000-4000-8000-000000000001'
  const teamA = '00000000-0000-4000-8000-000000000010'
  const teamB = '00000000-0000-4000-8000-000000000020'
  const teamCorrupt = '00000000-0000-4000-8000-000000000030'

  const teamARows = createDefaultDevModelRows().map((row) => row.presetKey === 'opus-daily'
    ? { ...row, editedFromDefault: true, notes: 'Team A exclusive policy.' }
    : row)
  const storedA: StoredDevModelPreferences = {
    revision: 3,
    defaultsVersion: 1,
    deletedPresetKeys: [],
    dismissedUpgradeVersion: null,
    lastUpgradeSummary: null,
    rows: teamARows,
  }
  const catalogA: StoredDevModelCatalog = {
    version: 1,
    sources: {
      'exec-cli:e1:codex': {
        sourceId: 'exec-cli:e1:codex',
        sourceKind: 'executor_cli',
        computerId: 'exec:e1',
        checkedAt: '2026-12-16T12:00:00.000Z',
        models: {
          'astra-6.3': {
            slug: 'astra-6.3',
            displayName: 'Astra 6.3',
            vendor: 'openai',
            kind: 'live',
            efforts: ['low', 'medium', 'high'],
          },
        },
      },
    },
  }

  const fakePrisma = {
    scopedSetting: {
      findMany: async ({ where }: { where: { organizationId: string; scope: string; teamId: string } }) => {
        if (where.teamId === teamA) {
          return [
            { key: DEV_MODEL_PREFERENCES_SETTING_KEY, value: storedA },
            { key: DEV_MODEL_CATALOG_SETTING_KEY, value: catalogA },
          ]
        }
        if (where.teamId === teamCorrupt) {
          return [{ key: DEV_MODEL_PREFERENCES_SETTING_KEY, value: { broken: true } }]
        }
        return []
      },
    },
  } as unknown as PrismaClient

  // No selected team -> null.
  assert.equal(await loadDevModelPreferencesPrompt(fakePrisma, { organizationId: orgId, teamId: null }), null)

  // Team A prompt matches compileDevModelPreferencesPrompt byte-for-byte (catalog filters stale xhigh).
  const promptA = await loadDevModelPreferencesPrompt(fakePrisma, { organizationId: orgId, teamId: teamA })
  const expectedA = compileDevModelPreferencesPrompt(teamARows, aggregateCatalogModels(catalogA.sources).bySlug).prompt
  assert.equal(promptA, expectedA)
  assert.ok(promptA?.includes('Team A exclusive policy.'))

  // Team B receives defaults only — zero leakage from Team A.
  const promptB = await loadDevModelPreferencesPrompt(fakePrisma, { organizationId: orgId, teamId: teamB })
  assert.ok(promptB && !promptB.includes('Team A exclusive policy.'))

  // Corrupt stored preferences -> logs warning and skips injection (NEVER falls back to defaults).
  const warnings: string[] = []
  const promptCorrupt = await loadDevModelPreferencesPrompt(fakePrisma, {
    organizationId: orgId,
    teamId: teamCorrupt,
    onError: (msg) => warnings.push(msg),
  })
  assert.equal(promptCorrupt, null)
  assert.equal(warnings.length, 1)

  // DB failure -> logs warning and returns null (never fails run).
  const failingPrisma = {
    scopedSetting: { findMany: async () => { throw new Error('connection lost') } },
  } as unknown as PrismaClient
  const dbWarnings: string[] = []
  const promptOnDbErr = await loadDevModelPreferencesPrompt(failingPrisma, {
    organizationId: orgId,
    teamId: teamA,
    onError: (msg) => dbWarnings.push(msg),
  })
  assert.equal(promptOnDbErr, null)
  assert.equal(dbWarnings.length, 1)
})

test('buildModelPrompt injects compiled Dev model preferences into initial system prompt only when supplied', () => {
  const prompt = "Use this table as the team's starting model & effort guidance by work type, not a hard boundary.\n\n| Priority | Model |"
  const withPrefs = buildModelPrompt([], makeContext('CTO'), 'Ship ticket #42', null, { devModelPreferences: prompt })
  const withoutPrefs = buildModelPrompt([], makeContext('Sales'), 'Send quote', null)

  assert.equal(withPrefs[0]?.role, 'system')
  assert.ok(typeof withPrefs[0]?.content === 'string' && withPrefs[0].content.includes(prompt))
  assert.ok(typeof withoutPrefs[0]?.content === 'string' && !withoutPrefs[0].content.includes(prompt))
})

test('shouldInjectDevModelPreferences enables interactive engineering planning without bloating non-dev agents', () => {
  const allEnabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((d) => d.id))
  const emptyPolicyTools = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, {}, null, 'shared').allowedIds
  const readinessOnlyTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_t3_readiness: true, dev_thread_start: false }, null, 'shared',
  ).allowedIds
  const devMachinesOnlyTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_machines: true, dev_thread_start: false, dev_t3_readiness: false },
    null, 'shared',
  ).allowedIds

  // Non-engineering agent in interactive chat -> never injected.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext, ticketWorkRun: false, engineeringPlanning: false, resolvedToolIds: emptyPolicyTools,
    }),
    false,
  )

  // CTO / engineering agent in interactive planning with dev_t3_readiness -> injected!
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext, ticketWorkRun: false, engineeringPlanning: true, resolvedToolIds: readinessOnlyTools,
    }),
    true,
  )

  // Without dev_t3_readiness or dev_thread_start -> still excluded even with engineeringPlanning.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext, ticketWorkRun: false, engineeringPlanning: true, resolvedToolIds: devMachinesOnlyTools,
    }),
    false,
  )

  // PA stays excluded even with engineeringPlanning.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext, agentKind: 'personal_assistant', ticketWorkRun: false,
      engineeringPlanning: true, resolvedToolIds: readinessOnlyTools,
    }),
    false,
  )
})

test('loadDevModelPreferencesPrompt appends observed fleet models & flags unverified defaults when requested', async () => {
  const orgId = '00000000-0000-4000-8000-000000000001'
  const teamA = '00000000-0000-4000-8000-000000000010'
  const fakePrisma = {
    scopedSetting: {
      findMany: async () => [],
    },
    team: {
      findFirst: async () => ({ externalTeamId: null }),
    },
    devEnvironment: {
      count: async () => 2,
    },
    executor: {
      findMany: async () => [
        {
          id: '00000000-0000-4000-8000-000000000111',
          lastSeenAt: new Date('2026-12-19T10:00:00.000Z'),
          localMcp: [
            {
              server: 'coding-sessions',
              available: true,
              observedAt: '2026-12-19T10:00:00.000Z',
              codingModelCatalog: {
                configDigest: `sha256:${'a'.repeat(64)}`,
                checkedAt: '2026-12-19T10:00:00.000Z',
                providers: {
                  claude: {
                    status: 'listed',
                    models: [{ id: 'claude-sonnet-4-6', displayName: 'Claude Sonnet 4.6', selectable: true, efforts: [] }],
                  },
                  codex: {
                    status: 'listed',
                    models: [{
                      id: 'gpt-5.4', displayName: 'GPT-5.4', selectable: true,
                      efforts: [{ level: 'medium' }, { level: 'high' }],
                    }],
                  },
                },
              },
            },
          ],
        },
      ],
    },
  } as unknown as PrismaClient

  const withFleet = await loadDevModelPreferencesPrompt(fakePrisma, {
    organizationId: orgId, teamId: teamA, includeFleetCatalog: true,
  })
  assert.ok(withFleet?.includes("### Cached Fleet Models Observed on This Team's Computers"))
  assert.ok(withFleet?.includes('2 T3 environments'))
  assert.ok(withFleet?.includes('`Claude Sonnet 4.6` (`claude-sonnet-4-6`)'))
  assert.ok(withFleet?.includes('`GPT-5.4` (`gpt-5.4`) [medium/high]'))
  assert.ok(withFleet?.includes('Not currently observed on this fleet'))
})
