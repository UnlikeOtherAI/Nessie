import assert from 'node:assert/strict'
import test from 'node:test'

import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityDecision } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { HumanAuthorityDeferredError } from '../human-authority.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { createAgentMessage } from './agent-message.js'
import {
  assertPersonalAssistantPresenceRunPlacement,
  PersonalAssistantPresencePlacementError,
} from './personal-assistant-presence-placement.js'
import type { RunContext } from './types.js'

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`
const principalUserId = id('1')

const presenceContext = (): RunContext => ({
  agent: {
    agentKind: 'personal_assistant',
    effort: 'medium',
    executionMode: 'inference',
    id: id('2'),
    model: null,
    name: 'Personal Assistant',
    parentAgentId: null,
    provider: null,
    systemPrompt: null,
  },
  boundAgentIds: [],
  channel: {
    id: id('3'),
    organizationId: id('4'),
    projectId: id('5'),
    systemChannelType: null,
    visibility: 'public',
    teamId: id('6'),
  },
  consumedSources: createConsumedSourceSink(),
  run: {
    createdAt: new Date('2026-08-31T00:00:00.000Z'),
    id: id('7'),
    principalUserId,
    replyPlacement: null,
    threadId: id('8'),
    trigger: null,
  },
  task: { id: id('9') },
})

test('a PA presence refuses to run when its exact binding no longer exists', async () => {
  const context = presenceContext()
  const prisma = {
    agentBinding: { findFirst: async () => null },
    organizationMember: { findFirst: async () => ({ id: id('10') }) },
  } as unknown as PrismaClient

  await assert.rejects(
    () => assertPersonalAssistantPresenceRunPlacement(prisma, context),
    (error: unknown) => error instanceof PersonalAssistantPresencePlacementError,
  )
})

const allowed: HumanAuthorityDecision = { status: 'allowed', recheckBy: null, entitlements: { kind: 'uoa',
  organizationId: 'company', organizationRole: 'guest', teamIds: ['team'], teamRoles: { team: 'guest' },
  userId: principalUserId } }
/** A turn as the worker holds it: signed in to a company, with this attempt's proof attached. */
const companyTurn = async (
  proof: HumanAuthorityDecision | { status: 'expired' },
  { actorId = principalUserId, organizationId = id('4') } = {},
): Promise<AuthorizedActionContext> => {
  const admission = {
    prepare: async () => ({ decision: allowed, receipt: {} }), consume: async () => proof,
  } as unknown as HumanAuthorityAdmission
  const { actorContext } = await prepareActorHumanAuthority(admission, {
    actor: { actorId, actorType: 'user', roles: ['guest'] },
    actionContext: { requestId: id('12'), teamId: id('6'), uoaIdentity: { subject: 'person', tokenVersion: 1,
      organizationId: 'company', teamId: 'team', assuranceCredentialId: id('13') } },
    tenant: { organizationId, teamId: id('6') },
  } as unknown as AuthorizedActionContext)
  assert.ok(actorContext)
  return actorContext
}
/** The assistant is placed, and its owner has no local membership row, as in every company. */
const placedByCompanyMember = {
  agentBinding: { findFirst: async () => ({ id: id('14') }) },
  organizationMember: { findFirst: async () => null },
} as unknown as PrismaClient

test('a company member asks their own assistant on the proof they hold, without a local row', async () => {
  const actor = await companyTurn(allowed)
  await assertPersonalAssistantPresenceRunPlacement(placedByCompanyMember, presenceContext(), actor)
})

test('an unanswered sign-in check keeps the question waiting instead of dropping it', async () => {
  for (const status of ['unavailable', 'expired'] as const) {
    const actor = await companyTurn({ status })
    await assert.rejects(
      () => assertPersonalAssistantPresenceRunPlacement(placedByCompanyMember, presenceContext(), actor),
      (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable',
    )
  }
})

test('no other proof stands in for the owner', async () => {
  for (const actor of [
    await companyTurn({ status: 'denied', interactionRequired: true }),
    await companyTurn(allowed, { actorId: id('15') }),
    await companyTurn(allowed, { organizationId: id('16') }),
    undefined,
  ]) {
    await assert.rejects(
      () => assertPersonalAssistantPresenceRunPlacement(placedByCompanyMember, presenceContext(), actor),
      (error: unknown) => error instanceof PersonalAssistantPresencePlacementError,
    )
  }
})

test('a PA presence run stamps each reply with its principal', async () => {
  const context = presenceContext()
  let messageData: Record<string, unknown> | undefined
  const transaction = {
    message: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        messageData = data
        return {
          id: id('11'),
          createdAt: new Date('2026-08-31T00:00:00.000Z'),
          threadId: context.run.threadId,
          content: 'Reply',
          role: 'assistant',
        }
      },
    },
    messageBasisScope: { createMany: async () => ({ count: 0 }) },
    runBasisScope: { createMany: async () => ({ count: 0 }) },
  }
  const prisma = {
    $transaction: async <T>(work: (tx: typeof transaction) => Promise<T>) => work(transaction),
  } as unknown as PrismaClient

  await createAgentMessage(prisma, context, {
    agentId: context.agent.id,
    content: 'Reply',
    role: 'assistant',
    threadId: context.run.threadId,
  })

  assert.equal(messageData?.onBehalfOfUserId, principalUserId)
})
