import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import {
  createDefaultStoredDevModelPreferences,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
} from '@nessie/schemas/dev-model-preferences'

import {
  loadDevModelPreferencesPrompt,
  shouldInjectDevModelPreferences,
} from './dev-model-preferences.js'
import { buildModelPrompt } from './prompt.js'
import { makeContext } from './prompt.fixture.js'

const ORG = '10000000-0000-4000-8000-000000000001'
const TEAM_A = '10000000-0000-4000-8000-00000000000a'
const TEAM_B = '10000000-0000-4000-8000-00000000000b'

const fakePrisma = (byTeam: Record<string, unknown>) => {
  const queries: Array<{ where: Record<string, unknown> }> = []
  const prisma = {
    scopedSetting: {
      findFirst: async (query: { where: Record<string, unknown> }) => {
        queries.push(query)
        const teamId = String(query.where.teamId ?? '')
        return teamId in byTeam ? { value: byTeam[teamId] } : null
      },
    },
  }
  return { prisma: prisma as unknown as PrismaClient, queries }
}

test('shouldInjectDevModelPreferences selects only CTO/Dev coding runs and excludes ordinary or confined runs', () => {
  const base = {
    resolvedToolIds: new Set<string>(),
    executorHandledNames: [] as string[],
    hasTicketWork: false,
    executorReach: null,
    isHandoffTurn: false,
    clientsReply: false,
    confined: false,
    emailTriggerReply: false,
    sentryTriage: false,
  }

  assert.equal(shouldInjectDevModelPreferences(base), false)
  assert.equal(shouldInjectDevModelPreferences({ ...base, resolvedToolIds: new Set(['dev_thread_start']) }), true)
  assert.equal(shouldInjectDevModelPreferences({ ...base, resolvedToolIds: new Set(['dev_t3_readiness']) }), true)
  assert.equal(shouldInjectDevModelPreferences({ ...base, resolvedToolIds: new Set(['dev_machines']) }), true)
  assert.equal(shouldInjectDevModelPreferences({ ...base, hasTicketWork: true }), true)
  assert.equal(shouldInjectDevModelPreferences({ ...base, executorHandledNames: ['coding_session_start'] }), true)
  assert.equal(shouldInjectDevModelPreferences({
    ...base,
    resolvedToolIds: new Set(['dev_thread_start']),
    clientsReply: true,
  }), false)
  assert.equal(shouldInjectDevModelPreferences({
    ...base,
    hasTicketWork: true,
    isHandoffTurn: true,
  }), false)
})

test('loadDevModelPreferencesPrompt enforces strict team scope and prevents cross-team leakage', async () => {
  const teamAPrefs = {
    ...createDefaultStoredDevModelPreferences(),
    rows: [
      {
        id: 'custom:team-a-only',
        presetKey: null,
        presetVersion: null,
        editedFromDefault: false,
        modelSlug: 'team-a-secret-model',
        workTypeKey: null,
        workTypeCustom: 'Team A Custom Work',
        effort: null,
        maxEffort: null,
        notes: 'Team A exclusive note',
      },
    ],
  }
  const { prisma, queries } = fakePrisma({ [TEAM_A]: teamAPrefs })

  const promptA = await loadDevModelPreferencesPrompt(prisma, { organizationId: ORG, teamId: TEAM_A })
  assert.ok(promptA)
  assert.match(promptA, /team-a-secret-model/)
  assert.match(promptA, /Team A Custom Work/)
  assert.deepEqual(queries[0]!.where, {
    organizationId: ORG,
    scope: 'team',
    teamId: TEAM_A,
    key: DEV_MODEL_PREFERENCES_SETTING_KEY,
  })

  // Team B has no saved row -> gets Nessie defaults, never Team A's custom row!
  const promptB = await loadDevModelPreferencesPrompt(prisma, { organizationId: ORG, teamId: TEAM_B })
  assert.ok(promptB)
  assert.equal(promptB.includes('team-a-secret-model'), false)
  assert.equal(promptB.includes('Team A Custom Work'), false)
  assert.match(promptB, /Use this table as the team's model & effort preference by work type\./)

  // Missing / invalid teamId -> returns null without querying!
  assert.equal(await loadDevModelPreferencesPrompt(prisma, { organizationId: ORG, teamId: null }), null)
  assert.equal(await loadDevModelPreferencesPrompt(prisma, { organizationId: ORG, teamId: '' }), null)
})

test('buildModelPrompt injects compiled Dev model preferences into initial system prompt only when supplied', () => {
  const table = "Use this table as the team's model & effort preference by work type.\n\n| Priority | Model |"
  const withTable = buildModelPrompt([], makeContext('CTO'), 'Ship the fix.', null, { devModelPreferences: table })
  const withoutTable = buildModelPrompt([], makeContext('Sales'), 'Send quote.', null)

  assert.equal(withTable[0]!.role, 'system')
  assert.equal(String(withTable[0]!.content).includes(table), true)
  assert.equal(String(withoutTable[0]!.content).includes('model & effort preference by work type'), false)
})
