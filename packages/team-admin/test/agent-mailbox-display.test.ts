import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { mailboxSenderName, resolveMailboxDisplayName, resolveMailboxSenderName,
  resolveMailboxTeamLabel } from '../src/agent-mailbox-display.js'

const identity = { subject: 'person-subject', organizationId: 'org-subject',
  teamId: 'team-subject', tokenVersion: 4 } as UoaSessionIdentity
const input = { agentId: 'pa', organizationId: 'local-org', principalUserId: 'local-person',
  displayName: 'Stale copied profile', uoaIdentity: identity }
const prisma = (agent: { agentKind: string; name: string }, binding: { externalOrgId: string | null;
  orgName: string | null; teamName: string | null }) => ({
  agent: { findUniqueOrThrow: async () => agent },
  user: { findUnique: async () => ({ uoaSub: identity.subject }) },
  organization: { findUnique: async () => ({ externalOrgId: binding.externalOrgId, name: binding.orgName }) },
  team: { findFirst: async () => ({ externalTeamId: binding.externalOrgId ? 'team-subject' : null,
    name: binding.teamName }) },
}) as unknown as PrismaClient
const pa = prisma({ agentKind: 'personal_assistant', name: 'Personal Assistant' },
  { externalOrgId: 'org-subject', orgName: null, teamName: null })

test('PA sender follows its person’s current UOA name', async () => {
  let currentName = 'Jane Smith'
  const deps = { readSelf: async () => ({ email: null, displayName: currentName, avatarUrl: undefined }) }
  assert.equal(await resolveMailboxDisplayName(pa, input, deps), 'Jane Smith.PA')
  currentName = 'Žaneta Smith'
  assert.equal(await resolveMailboxDisplayName(pa, input, deps), 'Žaneta Smith.PA')
})

test('PA sender cannot use another principal’s assertion or an absent UOA name', async () => {
  await assert.rejects(resolveMailboxDisplayName(pa, {
    ...input, uoaIdentity: { ...identity, subject: 'another-person' },
  }), /does not match/)
  await assert.rejects(resolveMailboxDisplayName(pa, input, {
    readSelf: async () => ({ email: null, displayName: null, avatarUrl: undefined }),
  }), /unavailable from UnlikeOtherAI/)
})

test('recipients read the agent and its team, or the organisation when the team has no name', async () => {
  const agent = { agentKind: 'standard', name: 'Research' }
  const readTeamNames = async () => ({ teamName: 'Design', orgName: 'Acme' })
  const bound = prisma(agent, { externalOrgId: 'org-subject', orgName: 'stale', teamName: 'stale' })
  assert.equal(await resolveMailboxSenderName(bound, { ...input, displayName: null, teamId: 'team' },
    { readTeamNames }), 'Research - Design', 'a bound team’s name is UOA’s, never the local copy')
  assert.equal(await resolveMailboxTeamLabel(bound, { organizationId: 'local-org', teamId: 'team', uoaIdentity: identity },
    { readTeamNames: async () => ({ teamName: '', orgName: 'Acme' }) }), 'Acme')
  await assert.rejects(resolveMailboxTeamLabel(bound, { organizationId: 'local-org', teamId: 'team' },
    { readTeamNames: async () => null }), /unavailable from UnlikeOtherAI/)
  const local = prisma(agent, { externalOrgId: null, orgName: 'Local org', teamName: null })
  assert.equal(await resolveMailboxSenderName(local, { ...input, displayName: null, teamId: 'team' }),
    'Research - Local org')
  assert.equal(mailboxSenderName('Research', null), 'Research')
  assert.equal(await resolveMailboxSenderName(bound, { ...input, displayName: null, teamId: 'team' },
    { readTeamNames: async () => null }), 'Research', 'an unavailable team name never holds a send back')
})
