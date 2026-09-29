import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import type { AgentModelOption } from '@nessie/schemas'

import { recordServedRequestShape, servedRequestShape } from '../src/deployment-model-rows.js'
import {
  isModelPairDisabled,
  loadDisabledModelPairs,
  loadDisabledTeamModelPairs,
  loadModelRequestShapeDecisions,
  loadTeamModelAvailabilityDecisions,
  MODEL_PAIR_SEPARATOR,
  modelPairKey,
  resolveModelRequestShape,
} from '../src/inference-model-availability.js'

/**
 * The exception list behind Admin › AI models.
 *
 * Two shapes are load-bearing and neither is obvious from the call sites: an
 * ABSENT row means available (so a model Ledger adds tomorrow is usable
 * tomorrow), and a half-empty pair is never "disabled" — a partial selection is
 * the Ledger validator's refusal to give, not this one's.
 */

const fakePrisma = (
  rows: { enabled: boolean; model: string; providerKey: string }[],
): { prisma: PrismaClient; seen: unknown[] } => {
  const seen: unknown[] = []
  const prisma = {
    inferenceModel: {
      findMany: async (args: unknown) => {
        seen.push(args)
        return rows
          .filter((row) => !row.enabled)
          .map((row) => ({ model: row.model, provider: { providerKey: row.providerKey } }))
      },
    },
  } as unknown as PrismaClient
  return { prisma, seen }
}

test('a pair key is provider and model, separated by a byte neither can contain', () => {
  assert.equal(modelPairKey('openai', 'gpt-5'), `openai${MODEL_PAIR_SEPARATOR}gpt-5`)
  // Without the NUL, ('a-b', 'c') and ('a', 'b-c') would collide on any
  // printable separator a Ledger service id or model name might itself use.
  assert.notEqual(modelPairKey('a-b', 'c'), modelPairKey('a', 'b-c'))
})

test('only an explicitly disabled row is loaded; everything else is available', async () => {
  const { prisma, seen } = fakePrisma([
    { enabled: false, model: 'deepseek-v4-flash', providerKey: 'deepseek' },
    { enabled: true, model: 'gpt-5-mini', providerKey: 'openai' },
  ])

  const disabled = await loadDisabledModelPairs(prisma, 'org-1')

  assert.deepEqual([...disabled], [modelPairKey('deepseek', 'deepseek-v4-flash')])
  assert.deepEqual(
    (seen[0] as { where: unknown }).where,
    { enabled: false, organizationId: 'org-1' },
    'the query is scoped to this organisation and to disabled rows only',
  )
})

test('request-shape decisions are read as an exception list too, in the wire spelling', async () => {
  const seen: unknown[] = []
  const prisma = {
    inferenceModel: {
      findMany: async (args: unknown) => {
        seen.push(args)
        return [
          { model: 'claude-sonnet-5', provider: { providerKey: 'anthropic' }, requestShape: 'anthropic_messages' },
          { model: 'gpt-5-mini', provider: { providerKey: 'openai' }, requestShape: 'chat_completions' },
        ]
      },
    },
  } as unknown as PrismaClient

  const decisions = await loadModelRequestShapeDecisions(prisma, 'org-1')

  assert.deepEqual([...decisions], [
    [modelPairKey('anthropic', 'claude-sonnet-5'), 'anthropic-messages'],
    [modelPairKey('openai', 'gpt-5-mini'), 'chat-completions'],
  ])
  assert.deepEqual(
    (seen[0] as { where: unknown }).where,
    { organizationId: 'org-1', requestShape: { not: null } },
    'only rows with a decision are read, for this organisation',
  )
})

test('the shape a pair runs on: the decision where served, a single served shape by itself, else Chat Completions', () => {
  // Every pair there was: Chat Completions, decided or not.
  assert.equal(resolveModelRequestShape(undefined, undefined), 'chat-completions')
  assert.equal(resolveModelRequestShape(['chat-completions'], undefined), 'chat-completions')
  // Served both ways: Chat Completions until the owner moves it.
  assert.equal(resolveModelRequestShape(['chat-completions', 'anthropic-messages'], undefined), 'chat-completions')
  assert.equal(resolveModelRequestShape(['chat-completions', 'anthropic-messages'], 'anthropic-messages'), 'anthropic-messages')
  // Messages only (Claude on Ledger's own Anthropic service): nothing to decide.
  assert.equal(resolveModelRequestShape(['anthropic-messages'], undefined), 'anthropic-messages')
  assert.equal(resolveModelRequestShape(['anthropic-messages'], 'anthropic-messages'), 'anthropic-messages')
  // A decision Ledger no longer serves is not honoured over what it does serve.
  assert.equal(resolveModelRequestShape(['chat-completions'], 'anthropic-messages'), 'chat-completions')
  assert.equal(resolveModelRequestShape(['anthropic-messages'], 'chat-completions'), 'anthropic-messages')

  assert.equal(servedRequestShape({ requestShapes: ['anthropic-messages'] }), 'anthropic-messages')
  assert.equal(servedRequestShape({ requestShapes: ['chat-completions'] }), 'chat-completions')
  assert.equal(servedRequestShape({}), 'chat-completions')
  assert.equal(servedRequestShape({ requestShapes: ['chat-completions', 'anthropic-messages'] }), null)
})

const claude = (requestShapes: AgentModelOption['requestShapes']): AgentModelOption => ({
  displayName: 'Claude Sonnet 5', model: 'claude-sonnet-5', provider: 'anthropic', providerDisplayName: 'Anthropic',
  requestShapes,
})

/** The organisation's rows as the recorder sees them, and what it wrote. */
const rowsFake = (state: {
  provider: { id: string } | null
  model: { id: string; requestShape: 'anthropic_messages' | 'chat_completions' | null } | null
}) => {
  const writes: Array<[string, unknown]> = []
  const prisma = {
    inferenceModel: {
      create: async ({ data }: { data: unknown }) => { writes.push(['model.create', data]); return { id: 'm-new' } },
      findFirst: async () => state.model,
      update: async (args: unknown) => { writes.push(['model.update', args]); return {} },
    },
    inferenceProvider: {
      create: async ({ data }: { data: unknown }) => { writes.push(['provider.create', data]); return { id: 'p-new', providerKey: 'anthropic' } },
      findFirst: async () => (state.provider ? { ...state.provider, providerKey: 'anthropic' } : null),
    },
  } as unknown as PrismaClient
  return { prisma, writes }
}

test('a Messages-only pair with no row has its wire recorded on a new available row', async () => {
  const { prisma, writes } = rowsFake({ model: null, provider: null })
  await recordServedRequestShape(prisma, { actorId: 'owner-1', option: claude(['anthropic-messages']), organizationId: 'org-1' })
  assert.deepEqual(writes.map(([kind]) => kind), ['provider.create', 'model.create'])
  const created = writes[1]?.[1] as Record<string, unknown>
  assert.equal(created.requestShape, 'anthropic_messages')
  assert.equal(created.enabled, true, 'recording the wire is not a disable')
  assert.equal(created.lifecycleStatus, 'draft', 'a container, never a routing override')
  assert.equal((writes[0]?.[1] as Record<string, unknown>).enabled, false)
})

test('a row with no shape yet gains the served one; a chosen shape is never overwritten', async () => {
  const filled = rowsFake({ model: { id: 'm-1', requestShape: null }, provider: { id: 'p-1' } })
  await recordServedRequestShape(filled.prisma, { actorId: 'owner-1', option: claude(['anthropic-messages']), organizationId: 'org-1' })
  assert.deepEqual(filled.writes, [['model.update', {
    data: { requestShape: 'anthropic_messages', updatedByActorId: 'owner-1' },
    where: { id: 'm-1' },
  }]])

  const chosen = rowsFake({ model: { id: 'm-1', requestShape: 'chat_completions' }, provider: { id: 'p-1' } })
  await recordServedRequestShape(chosen.prisma, { actorId: 'owner-1', option: claude(['anthropic-messages']), organizationId: 'org-1' })
  assert.deepEqual(chosen.writes, [])
})

test('a pair served both ways, or on Chat Completions alone, writes nothing: there is nothing the worker lacks', async () => {
  for (const shapes of [['chat-completions', 'anthropic-messages'] as const, ['chat-completions'] as const, undefined]) {
    const { prisma, writes } = rowsFake({ model: null, provider: null })
    await recordServedRequestShape(prisma, { actorId: 'owner-1', option: claude(shapes ? [...shapes] : undefined), organizationId: 'org-1' })
    assert.deepEqual(writes, [], `nothing written for ${JSON.stringify(shapes)}`)
  }
})

test('a pair with no row at all is available — the list is exceptions, not an allow-list', () => {
  const disabled = new Set([modelPairKey('deepseek', 'deepseek-v4-flash')])

  assert.equal(isModelPairDisabled(disabled, 'deepseek', 'deepseek-v4-flash'), true)
  assert.equal(isModelPairDisabled(disabled, 'openai', 'gpt-5-mini'), false)
  // Same model id under a provider nobody switched off stays available.
  assert.equal(isModelPairDisabled(disabled, 'openai', 'deepseek-v4-flash'), false)
})

test('a half-empty selection is never reported as disabled', () => {
  const disabled = new Set([modelPairKey('deepseek', 'deepseek-v4-flash')])

  for (const [provider, model] of [
    [null, 'deepseek-v4-flash'],
    ['deepseek', null],
    [undefined, undefined],
    ['  ', 'deepseek-v4-flash'],
  ] as [string | null | undefined, string | null | undefined][]) {
    assert.equal(isModelPairDisabled(disabled, provider, model), false)
  }
})

test('surrounding whitespace on a stored selection does not smuggle a disabled pair through', () => {
  const disabled = new Set([modelPairKey('deepseek', 'deepseek-v4-flash')])

  assert.equal(isModelPairDisabled(disabled, ' deepseek ', ' deepseek-v4-flash '), true)
})

test('team decisions are scoped to one team and retain an explicit re-enable', async () => {
  const seen: unknown[] = []
  const prisma = {
    teamInferenceModelAvailability: {
      findMany: async (args: unknown) => {
        seen.push(args)
        const rows = [
          { enabled: false, model: 'gpt-5-mini', provider: 'openai' },
          { enabled: true, model: 'claude-sonnet', provider: 'anthropic' },
        ]
        const enabled = (args as { where: { enabled?: boolean } }).where.enabled
        return enabled === undefined ? rows : rows.filter((row) => row.enabled === enabled)
      },
    },
  } as unknown as PrismaClient

  const decisions = await loadTeamModelAvailabilityDecisions(prisma, 'team-1')
  const disabled = await loadDisabledTeamModelPairs(prisma, 'team-1')

  assert.equal(decisions.get(modelPairKey('openai', 'gpt-5-mini')), false)
  assert.equal(decisions.get(modelPairKey('anthropic', 'claude-sonnet')), true)
  assert.deepEqual([...disabled], [modelPairKey('openai', 'gpt-5-mini')])
  assert.deepEqual(
    (seen[0] as { where: unknown }).where,
    { teamId: 'team-1' },
    'decisions never bleed across UOA-backed teams',
  )
  assert.deepEqual(
    (seen[1] as { where: unknown }).where,
    { enabled: false, teamId: 'team-1' },
    'the picker and validator only load explicit team disables',
  )
})
