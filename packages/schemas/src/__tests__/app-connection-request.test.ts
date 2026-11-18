import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AppConnectionRequestConsentSnapshotSchema,
  AppConnectRequestToolInputSchema,
  AppSearchToolInputSchema,
  AppSearchToolOutputSchema,
  AppSetupCardCandidateSchema,
  AppSetupCardPresenterSchema,
  AppSetupCardSchema,
} from '../app-connection-request.js'
import { appTrustState, AppTrustStateSchema } from '../app-trust.js'

const id = '8f3a5a00-0e64-4d10-a517-0d0b69c1d101'

test('app setup message metadata is only an opaque request pointer', () => {
  assert.deepEqual(AppSetupCardSchema.parse({
    card: { kind: 'app_connect_request', requestId: id, schemaVersion: 1 },
  }), {
    card: { kind: 'app_connect_request', requestId: id, schemaVersion: 1 },
  })

  assert.equal(AppSetupCardSchema.safeParse({
    card: {
      authorizationUrl: 'https://provider.example/authorize',
      kind: 'app_connect_request',
      requestId: id,
      schemaVersion: 1,
    },
  }).success, false)
})

test('app setup request input is bounded and only accepts catalogue ids', () => {
  assert.equal(AppConnectRequestToolInputSchema.safeParse({
    candidateCatalogEntryIds: [id, id, id, id],
    reason: 'Connect Linear.',
  }).success, false)
  assert.equal(AppConnectRequestToolInputSchema.safeParse({
    candidateCatalogEntryIds: [id],
    endpoint: 'https://connector.example/mcp',
    reason: 'Connect Linear.',
  }).success, false)
})

test('app setup presenter never carries account, instance or authorization fields', () => {
  const card = {
    action: 'begin',
    agent: { id, name: 'KiloResearcher' },
    candidates: [{
      authMethod: 'oauth2',
      capabilityCount: 67,
      catalogEntryId: id,
      displayName: 'Linear',
      iconUrl: '/api/attachments/linear-icon',
      shortDescription: 'Project planning and issue tracking.',
      trust: 'reviewed',
      trustLevel: 'verified',
    }],
    detail: null,
    expiresAt: '2026-09-02T12:00:00.000Z',
    failureCode: null,
    requestId: id,
    scope: { label: 'Only you', scopeType: 'user' },
    selectedCatalogEntryId: null,
    status: 'offered',
  }

  assert.equal(AppSetupCardPresenterSchema.safeParse(card).success, true)
  assert.equal(AppSetupCardPresenterSchema.safeParse({
    ...card,
    authorizationUrl: 'https://provider.example/authorize',
  }).success, false)
  assert.equal(AppSetupCardPresenterSchema.safeParse({
    ...card,
    mcpInstanceId: id,
  }).success, false)
})

const safe = {
  authMethod: 'oauth2',
  capabilityCount: 12,
  catalogEntryId: id,
  displayName: 'GitHub',
  iconUrl: null,
  shortDescription: 'Repositories, issues and pull requests.',
} as const
const presentation = { ...safe, trustLevel: 'community' } as const

test('app search accepts includeUnreviewed and nothing it does not know', () => {
  assert.deepEqual(AppSearchToolInputSchema.parse({ query: 'připoj github', includeUnreviewed: true }),
    { query: 'připoj github', includeUnreviewed: true })
  assert.equal(AppSearchToolInputSchema.safeParse({ query: 'githb', includeUnreviewed: 'yes' }).success, false)
  assert.equal(AppSearchToolInputSchema.safeParse({ query: 'githb', endpoint: 'https://x.example' }).success, false)
})

test('an app search result says why it is offered instead of carrying the raw trust level', () => {
  const output = { apps: [{ ...safe, support: 'not_reviewed' }], note: 'Nessie has not reviewed it.' }
  assert.deepEqual(AppSearchToolOutputSchema.parse(output), output)
  assert.equal(AppSearchToolOutputSchema.safeParse({ apps: output.apps }).success, false)
  assert.equal(AppSearchToolOutputSchema.safeParse({ ...output,
    apps: [{ ...safe, support: 'trusted' }] }).success, false)
  assert.equal(AppSearchToolOutputSchema.safeParse({ ...output,
    apps: [{ ...presentation, support: 'connected' }] }).success, false)
  assert.equal(AppSearchToolOutputSchema.safeParse({ ...output,
    apps: [{ ...safe, support: 'connected', endpointHost: 'mcp.github.com' }] }).success, false)
  assert.equal(AppSearchToolOutputSchema.safeParse({ ...output,
    apps: Array.from({ length: 11 }, () => ({ ...safe, support: 'connected' })) }).success, false)
})

test('a card candidate carries the live trust state; an old consent snapshot still parses', () => {
  assert.equal(AppSetupCardCandidateSchema.safeParse({ ...presentation, trust: 'notReviewed' }).success, true)
  assert.equal(AppSetupCardCandidateSchema.safeParse(presentation).success, false)
  assert.equal(AppSetupCardCandidateSchema.safeParse({ ...presentation, trust: 'trusted' }).success, false)
  // Rows written before `trust` existed hold the plain safe presentation.
  assert.equal(AppConnectionRequestConsentSnapshotSchema.safeParse({
    agent: { id, name: 'Personal Assistant' },
    candidates: [presentation],
    scope: { label: 'Only you', scopeId: id, scopeType: 'user' },
  }).success, true)
})

test('the shared trust decision names one of the four schema states', () => {
  const state = appTrustState({ appSource: 'mcp_registry', classification: 'checked', madeByNessie: false,
    nessieApproved: false, trustLevel: 'community' })
  assert.equal(state, 'reviewed')
  assert.deepEqual(AppTrustStateSchema.options, ['reviewed', 'made', 'notReviewed', 'blocked'])
})
