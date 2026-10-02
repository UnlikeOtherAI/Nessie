import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildVisibleAgentWhere } from '@nessie/db'
import {
  resolveDisclosureViewer,
  type DisclosureAccessPrisma,
} from '../src/disclosure-access.js'
import { viewerSatisfiesBasis } from '../src/disclosure-predicate.js'
import { disclosureIds, installDisclosureUnitDirectory,
  originalDisclosureFixture } from './helpers/disclosure-unit-fixture.js'

installDisclosureUnitDirectory()

const buildPrisma = (
  visibleAgentIds: readonly string[],
  options: { agentExists?: boolean; liveMembership?: boolean } = {},
) => {
  const agentQueries: unknown[] = []
  const prisma = {
    agent: {
      findFirst: async () => options.agentExists === false ? null : ({
        bindings: [], id: 'agent-1', projectId: null, teamId: null,
      }),
      findMany: async (args: unknown) => {
        agentQueries.push(args)
        return visibleAgentIds.map((id) => ({ id }))
      },
    },
    channel: { findMany: async () => [] },
    channelMember: {
      findMany: async () => [{ channelId: 'channel-1' }],
    },
    organization: {
      findUnique: async () => ({ externalOrgId: null }),
    },
    organizationMember: {
      findFirst: async () => options.liveMembership === false ? null : { id: 'membership-1' },
    },
    projectMember: {
      findMany: async () => [{ projectId: 'project-1' }],
    },
    productAccountLink: { findUnique: async () => null },
    team: { findMany: async () => [] },
    teamMember: {
      findMany: async () => [{ teamId: 'team-1' }],
    },
  } as unknown as DisclosureAccessPrisma
  return { agentQueries, prisma }
}

test('resolved viewers carry agent scopes for exactly the agents they can see', async () => {
  const original = await originalDisclosureFixture()
  const { agentQueries, prisma } = buildPrisma(['agent-1', 'agent-2'])

  const viewer = await original.run(() => resolveDisclosureViewer(
    prisma, disclosureIds.organization, disclosureIds.reader,
  ))

  assert.equal(viewer.kind, 'user')
  assert.deepEqual(
    viewer.kind === 'user'
      ? viewer.scopes.filter((scope) => scope.scopeType === 'agent')
      : [],
    [
      { scopeId: 'agent-1', scopeType: 'agent' },
      { scopeId: 'agent-2', scopeType: 'agent' },
    ],
  )
  assert.deepEqual(agentQueries, [{
    select: { id: true },
    where: buildVisibleAgentWhere({ organizationId: disclosureIds.organization, userId: disclosureIds.reader }),
  }])
})

test('an agent-scoped reply is visible only to a viewer who can see that agent', async () => {
  const original = await originalDisclosureFixture()
  const basis = [{ scopeId: 'agent-1', scopeType: 'agent' }]
  const entitled = await original.run(() => resolveDisclosureViewer(
    buildPrisma(['agent-1']).prisma, disclosureIds.organization, disclosureIds.reader,
  ))
  const peerOriginal = await originalDisclosureFixture(disclosureIds.peer)
  const unentitled = await peerOriginal.run(() => resolveDisclosureViewer(
    buildPrisma([]).prisma, disclosureIds.organization, disclosureIds.peer,
  ))

  assert.equal(viewerSatisfiesBasis(basis, entitled), true)
  assert.equal(viewerSatisfiesBasis(basis, unentitled), false)
})

test('a human with no current membership is denied and never queries agent visibility', async () => {
  const original = await originalDisclosureFixture()
  const missing = buildPrisma(['agent-1'])
  const inactive = buildPrisma(['agent-1'])
  const revokedOriginal = await originalDisclosureFixture()
  revokedOriginal.revoke()

  const withoutUser = await original.run(() => resolveDisclosureViewer(
    missing.prisma, disclosureIds.organization, null,
  ))
  await assert.rejects(revokedOriginal.run(() => resolveDisclosureViewer(
    inactive.prisma, disclosureIds.organization, disclosureIds.reader,
  )), { code: 'AUTHORITY_REVOKED' })

  assert.deepEqual(withoutUser, { kind: 'denied' })
  assert.equal(viewerSatisfiesBasis([], withoutUser), false)
  assert.equal(viewerSatisfiesBasis([{ scopeId: 'agent-1', scopeType: 'agent' }], withoutUser), false)
  assert.equal(missing.agentQueries.length, 0)
  assert.equal(inactive.agentQueries.length, 0)
})

test('an unknown autonomous agent is denied rather than treated as no-human automation', async () => {
  const original = await originalDisclosureFixture()
  const { prisma } = buildPrisma([], { agentExists: false })

  const viewer = await original.run(() => resolveDisclosureViewer(
    prisma, disclosureIds.organization, null, { agentId: 'missing-agent' },
  ))

  assert.deepEqual(viewer, { kind: 'denied' })
  assert.equal(viewerSatisfiesBasis([], viewer), false)
})

test('an original viewer admission denies another organization or a person outside its roster', async () => {
  const original = await originalDisclosureFixture()
  const { prisma } = buildPrisma([])
  const accepted = await original.run(() => resolveDisclosureViewer(
    prisma, disclosureIds.organization, disclosureIds.reader,
  ))
  const wrongUser = await original.run(() => resolveDisclosureViewer(
    prisma, disclosureIds.organization, disclosureIds.peer,
  ))
  const wrongOrg = await original.run(() => resolveDisclosureViewer(
    prisma, disclosureIds.otherOrganization, disclosureIds.reader,
  ))

  assert.equal(accepted.kind, 'user')
  assert.deepEqual(wrongUser, { kind: 'denied' })
  assert.deepEqual(wrongOrg, { kind: 'denied' })
})

