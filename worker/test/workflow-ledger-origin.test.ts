import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { attributionFromActorContext } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { resolveWorkflowLedgerActorContext } from '../src/control/workflow-ledger-origin.js'

// Who a trigger-fired workflow run's Ledger-signed steps are made for: the
// person who armed the trigger, read back from its launch origin, or nobody.
// The real fire path, the membership recheck against Postgres and the two
// steps that use this are proved in test/db/workflow-trigger-ledger-origin.test.ts.

const ORG = '00000000-0000-4000-8000-0000000000a1'
const TEAM = '00000000-0000-4000-8000-0000000000b1'
const OTHER_TEAM = '00000000-0000-4000-8000-0000000000b2'
const CREATOR = '00000000-0000-4000-8000-0000000000c1'
const SOMEBODY_ELSE = '00000000-0000-4000-8000-0000000000c2'
const INSTALLATION = '00000000-0000-4000-8000-0000000000d1'
const RUN = '00000000-0000-4000-8000-0000000000e1'

const uoaIdentity = { organizationId: 'uoa-org', subject: 'uoa-sub', teamId: 'uoa-team', tokenVersion: 17 }

/** What a scheduled, webhook or event trigger starts a workflow run as. */
const serviceContext: AuthorizedActionContext = {
  actionContext: { correlationId: 'trigger:t1', purpose: 'trigger:webhook', requestId: 'fire-1' },
  actor: { actorId: INSTALLATION, actorType: 'service', roles: ['system'] },
  tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
}

const captured = (origin: Record<string, unknown> = {}) => ({
  authorUserId: CREATOR,
  createdByUserId: CREATOR,
  launchOrigin: { organizationId: ORG, teamId: TEAM, uoaIdentity, userId: CREATOR, ...origin },
})

type Standing = { member?: boolean; project?: boolean; team?: boolean }

// The run with its installation and trigger, then the three membership reads
// of the recheck — every query the resolver makes, and no other.
const fakePrisma = (
  trigger: { config: unknown; type?: string; workflowInstallationId?: string | null } | null,
  standing: Standing = {},
  installationTeamId: string | null = TEAM,
) => {
  const reads: string[] = []
  const found = (present: boolean | undefined) => (present === false ? null : { id: 'row' })
  const prisma = {
    organizationMember: {
      findFirst: async () => {
        reads.push('organizationMember')
        return found(standing.member)
      },
    },
    project: {
      findFirst: async () => {
        reads.push('project')
        return found(standing.project)
      },
    },
    team: {
      findFirst: async () => {
        reads.push('team')
        return found(standing.team)
      },
    },
    workflowRun: {
      findUnique: async () => {
        reads.push('workflowRun')
        return {
          installation: { id: INSTALLATION, organizationId: ORG, projectId: null, teamId: installationTeamId },
          trigger: trigger && {
            type: 'webhook',
            workflowInstallationId: INSTALLATION,
            ...trigger,
          },
        }
      },
    },
  } as unknown as PrismaClient
  return { prisma, reads }
}

const resolve = (prisma: PrismaClient, actorContext: AuthorizedActionContext = serviceContext) =>
  resolveWorkflowLedgerActorContext(prisma, { actorContext, workflowRunId: RUN })

const refusal = (detail: string, remedy = 'Create the trigger again while signed in, then pause the old one.') => ({
  ok: false,
  summary:
    'This step\'s call is signed as the person who created the trigger that started this run, '
    + `which is not possible: ${detail}. ${remedy}`,
})

test('a run a person started names that person, and no trigger is consulted', async () => {
  const { prisma, reads } = fakePrisma({ config: captured({ userId: SOMEBODY_ELSE }) })
  const started: AuthorizedActionContext = {
    ...serviceContext,
    actor: { actorId: SOMEBODY_ELSE, actorType: 'user', roles: ['owner'] },
  }
  assert.deepEqual(await resolve(prisma, started), { ok: true, actorContext: started })

  // A run already acting for somebody keeps that person too.
  const delegated: AuthorizedActionContext = {
    ...serviceContext,
    actionContext: { ...serviceContext.actionContext, effectiveUserId: SOMEBODY_ELSE as never },
  }
  assert.deepEqual(await resolve(prisma, delegated), { ok: true, actorContext: delegated })
  assert.deepEqual(reads, [])
})

test('a trigger-fired run is attributed to the person who armed the trigger, in the workflow’s team', async () => {
  const { prisma } = fakePrisma({ config: captured() })
  const resolved = await resolve(prisma)
  assert.ok(resolved.ok)

  // Attribution and signing: the creator, their team, their captured identity.
  const attribution = attributionFromActorContext(resolved.actorContext, { runId: RUN })
  assert.equal(attribution.userId, CREATOR)
  assert.equal(attribution.teamId, TEAM)
  assert.equal(attribution.organizationId, ORG)
  assert.deepEqual(attribution.uoaIdentity, uoaIdentity)
  // The run still acts as its installation: the actor is untouched.
  assert.deepEqual(resolved.actorContext.actor, serviceContext.actor)
  assert.equal(attribution.actorId, INSTALLATION)
  assert.equal(attribution.actorType, 'service')
  // And the context it was handed is not rewritten.
  assert.equal(serviceContext.actionContext.effectiveUserId, undefined)
})

test('an origin saved without an identity lends none, and none is borrowed from the run', async () => {
  const { prisma } = fakePrisma({ config: captured({ uoaIdentity: undefined }) })
  const carrying: AuthorizedActionContext = {
    ...serviceContext,
    actionContext: { ...serviceContext.actionContext, uoaIdentity: { ...uoaIdentity, subject: 'somebody-else' } },
  }
  const resolved = await resolve(prisma, carrying)
  assert.ok(resolved.ok)
  assert.equal(attributionFromActorContext(resolved.actorContext).userId, CREATOR)
  assert.equal(attributionFromActorContext(resolved.actorContext).uoaIdentity, undefined)
})

test('an installation with no team is attributed through the creator’s', async () => {
  const { prisma } = fakePrisma({ config: captured({ teamId: OTHER_TEAM }) }, {}, null)
  const resolved = await resolve(prisma, { ...serviceContext, tenant: { organizationId: parseOrganizationId(ORG) } })
  assert.ok(resolved.ok)
  assert.equal(attributionFromActorContext(resolved.actorContext).teamId, OTHER_TEAM)
})

test('a trigger with no saved person lends nobody, and says how to give it one', async () => {
  // What every workflow trigger created before capture looks like, whatever its type.
  for (const type of ['scheduled', 'interval', 'webhook', 'event']) {
    const { prisma, reads } = fakePrisma({ config: { authorUserId: CREATOR, cron: '0 9 * * *' }, type })
    assert.deepEqual(await resolve(prisma), refusal(
      'the trigger has no person saved on it',
      'Open the trigger and save it again while signed in: whoever saves it is who the call is made for.',
    ), type)
    // Authorship is not an identity: nothing is rechecked, because nobody is named.
    assert.deepEqual(reads, ['workflowRun'])
  }
})

test('a damaged origin is refused whole, never partly trusted', async () => {
  const mismatched = fakePrisma({ config: { ...captured(), createdByUserId: SOMEBODY_ELSE } })
  assert.deepEqual(
    await resolve(mismatched.prisma),
    refusal('its saved user does not match its immutable launch origin'),
  )
  const halfFormed = fakePrisma({ config: { createdByUserId: CREATOR, launchOrigin: { userId: CREATOR } } })
  assert.deepEqual(
    await resolve(halfFormed.prisma),
    refusal('its saved user or launch origin is missing or malformed'),
  )
  const malformedIdentity = fakePrisma({ config: captured({ uoaIdentity: { subject: '' } }) })
  assert.deepEqual(
    await resolve(malformedIdentity.prisma),
    refusal('its saved user or launch origin is missing or malformed'),
  )
  const otherOrganization = fakePrisma({
    config: captured({ organizationId: '00000000-0000-4000-8000-0000000000a2' }),
  })
  assert.deepEqual(
    await resolve(otherOrganization.prisma),
    refusal('its saved organization no longer matches the target'),
  )
})

test('a creator who stood in another team does not move the workflow’s spend there', async () => {
  const { prisma, reads } = fakePrisma({ config: captured({ teamId: OTHER_TEAM }) })
  assert.deepEqual(await resolve(prisma), refusal(
    'the trigger was created from a different team than this workflow\'s',
    'Create the trigger again from this workflow\'s team, then pause the old one.',
  ))
  assert.deepEqual(reads, ['workflowRun'])
})

test('a creator who has since left stops lending their name', async () => {
  const restore = 'Restore that person\'s access, or create the trigger again as someone in this team and pause the old one.'
  const deactivated = fakePrisma({ config: captured() }, { member: false })
  assert.deepEqual(
    await resolve(deactivated.prisma),
    refusal('its saved user is no longer an active member of its saved organization', restore),
  )
  const leftTeam = fakePrisma({ config: captured() }, { team: false })
  assert.deepEqual(
    await resolve(leftTeam.prisma),
    refusal(
      'its saved team does not belong to its saved organization and project, or its saved user is no longer a member',
      restore,
    ),
  )
})

test('a run no trigger of this installation fired has no creator to ask', async () => {
  // Started by an agent or a service with no trigger behind it.
  const untriggered = fakePrisma(null)
  assert.deepEqual(await resolve(untriggered.prisma), { ok: true, actorContext: serviceContext })
  // A trigger row that belongs to another installation lends nothing either.
  const foreign = fakePrisma({ config: captured(), workflowInstallationId: '00000000-0000-4000-8000-0000000000d2' })
  assert.deepEqual(await resolve(foreign.prisma), { ok: true, actorContext: serviceContext })
  assert.deepEqual(foreign.reads, ['workflowRun'])
})
