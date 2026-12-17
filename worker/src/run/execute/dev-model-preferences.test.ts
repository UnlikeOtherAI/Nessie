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
  systemSlug: null as string | null,
  resolvedToolIds: new Set<string>(),
  executorHandledNames: [] as string[],
  executorReach: null,
  isHandoffTurn: false,
  clientsReply: false,
  confined: false,
  emailTriggerReply: false,
  sentryTriage: false,
}

test('shouldInjectDevModelPreferences gates strictly on CTO/Dev coding reach or coding tools', () => {
  // Ordinary assistant or Sales/Marketing agent without coding tools/reach: excluded.
  assert.equal(shouldInjectDevModelPreferences(baseContext), false)

  // Non-coding executor reach (codingSessions absent): excluded.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      executorReach: {
        kind: 'bound',
        machineLabel: 'Office Mac',
        machineKind: 'shared',
        online: true,
        localMcpServers: [],
        codingSessions: null,
      } as never,
    }),
    false,
  )

  // Item 4: Real tool-policy resolution — ordinary agents get `dev_t3_readiness` and non-explicit builtins
  // by default, so `{}`, `{ dev_machines: true }`, and readiness-only policies MUST NOT inject the table!
  const allEnabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((d) => d.id))
  const emptyPolicyTools = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, {}, null, 'shared').allowedIds
  assert.equal(emptyPolicyTools.has('dev_t3_readiness'), true, 'sanity: readiness is granted by default')
  assert.equal(
    shouldInjectDevModelPreferences({ ...baseContext, agentToolPolicy: {}, resolvedToolIds: emptyPolicyTools }),
    false,
  )
  const devMachinesPolicyTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_machines: true }, null, 'shared',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext, agentToolPolicy: { dev_machines: true }, resolvedToolIds: devMachinesPolicyTools,
    }),
    false,
  )
  const readinessOnlyTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_t3_readiness: true }, null, 'shared',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext, agentToolPolicy: { dev_t3_readiness: true }, resolvedToolIds: readinessOnlyTools,
    }),
    false,
  )
  const launchGrantedTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_thread_start: true }, null, 'shared',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext, agentToolPolicy: { dev_thread_start: true }, resolvedToolIds: launchGrantedTools,
    }),
    true,
  )
  const paTools = resolveAgentTools(
    allEnabled, BUILTIN_TOOL_DEFINITIONS, { dev_thread_start: true }, null, 'personal_assistant',
  ).allowedIds
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      agentKind: 'personal_assistant',
      agentToolPolicy: { dev_thread_start: true },
      resolvedToolIds: paTools,
    }),
    false,
  )

  // Nonexistent t3_session_start/send and read-only listings never qualify.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      agentToolPolicy: { dev_machines: true, dev_t3_readiness: true },
      resolvedToolIds: new Set(['dev_machines', 'dev_t3_readiness', 'coding_session_list', 'ticket_update']),
      executorHandledNames: new Set(['coding_session_list', 't3_catalog_list', 't3_session_start']),
    }),
    false,
  )

  // Explicit Dev coding launch/drive tool granted by policy: included.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      agentToolPolicy: { dev_thread_start: true },
      resolvedToolIds: new Set(['dev_thread_start']),
    }),
    true,
  )

  // Bound coding-session executor reach: included.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      executorReach: {
        kind: 'bound',
        machineLabel: 'Build Box',
        machineKind: 'shared',
        online: true,
        localMcpServers: [],
        codingSessions: { available: true },
      } as never,
    }),
    true,
  )

  // Executor-handled coding_session_start/send tools: included.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      executorHandledNames: new Set(['coding_session_start']),
    }),
    true,
  )

  // Personal Assistant and non-CTO global specialists NEVER get Dev model preferences even with coding reach/tools.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      agentKind: 'personal_assistant',
      resolvedToolIds: new Set(['dev_thread_start', 'coding_session_list']),
      executorReach: {
        kind: 'bound',
        machineLabel: 'Personal Mac',
        machineKind: 'private',
        online: true,
        localMcpServers: [],
        codingSessions: { available: true },
      } as never,
    }),
    false,
  )
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      systemSlug: 'cfo',
      resolvedToolIds: new Set(['dev_thread_start']),
    }),
    false,
  )

  // Confined / client reply / handoff / email / sentry runs: excluded even with coding tools.
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      resolvedToolIds: new Set(['dev_thread_start']),
      confined: true,
    }),
    false,
  )
  assert.equal(
    shouldInjectDevModelPreferences({
      ...baseContext,
      resolvedToolIds: new Set(['dev_thread_start']),
      clientsReply: true,
    }),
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
  const prompt = "Use this table as the team's model & effort preference by work type.\n\n| Priority | Model |"
  const withPrefs = buildModelPrompt([], makeContext('CTO'), 'Ship ticket #42', null, { devModelPreferences: prompt })
  const withoutPrefs = buildModelPrompt([], makeContext('Sales'), 'Send quote', null)

  assert.equal(withPrefs[0]?.role, 'system')
  assert.ok(typeof withPrefs[0]?.content === 'string' && withPrefs[0].content.includes(prompt))
  assert.ok(typeof withoutPrefs[0]?.content === 'string' && !withoutPrefs[0].content.includes(prompt))
})
