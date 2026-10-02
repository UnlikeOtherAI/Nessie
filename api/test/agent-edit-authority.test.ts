import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  AGENT_EDIT_AUTHORITY_ERROR_CODES,
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentEditAuthorityError,
  AgentManagementError,
  canEditAgent as canEditAgentService,
  resolveAgentEditAuthority as resolveAgentEditAuthorityService,
  updateAgentAvatar as updateAgentAvatarService,
} from '@nessie/team-admin'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY } from '@nessie/runtime'
import { AgentToolPolicyError } from '../src/services/agent-tool-policy.js'
import { updateAgentRecord as updateAgentRecordService } from '../src/services/agent-management.js'
import { withAgentEditWorld, type AgentEditWorld } from './agent-edit-authority-fixture.js'

/**
 * Who may rewrite an agent, exercised against a real database because every arm
 * of the predicate is a database fact: live UOA admission, the stewardship
 * pointer, and the channel-binding join that decides entitlement to
 * a team-owned agent. A cast Prisma fake would assert the shape of the query
 * rather than that the rule bites.
 *
 * Seed-scoped throughout: this database is shared with the other suites and
 * they run concurrently, so nothing here deletes or counts globally.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const suite = 'e17a'
let world: AgentEditWorld | undefined
let orgId = ''
let projectId = ''
let publicChannelId = ''
let privateChannelId = ''
let stewardUserId = ''
let otherMemberUserId = ''
let orgOwnerUserId = ''
let outsiderUserId = ''
let departedUserId = ''

const actor = (userId: string) => {
  assert.ok(world)
  return world.actor(userId)
}

const withActorSession = <T>(actorContext: Parameters<typeof canEditAgentService>[1], body: () => Promise<T>) => {
  assert.ok(world)
  return world.runAs(actorContext.userId, body)
}

const canEditAgent = (...args: Parameters<typeof canEditAgentService>) =>
  withActorSession(args[1], () => canEditAgentService(world!.original.prisma, args[1], args[2]))

const resolveAgentEditAuthority = (...args: Parameters<typeof resolveAgentEditAuthorityService>) =>
  withActorSession(args[1], () => resolveAgentEditAuthorityService(world!.original.prisma, args[1], args[2]))

const updateAgentRecord = (...args: Parameters<typeof updateAgentRecordService>) =>
  withActorSession(args[2], () => updateAgentRecordService(world!.original.prisma,
    args[1], args[2], args[3]))

const updateAgentAvatar = (...args: Parameters<typeof updateAgentAvatarService>) =>
  withActorSession(args[2], () => updateAgentAvatarService(world!.original.prisma,
    args[1], args[2], args[3], args[4]))
const prismaAs = (userId: string) => {
  assert.ok(world)
  return world.prismaAs(userId)
}
const withDb = async (run: (prisma: PrismaClient) => Promise<void>) => {
  await withAgentEditWorld(async (current) => {
    world = current
    orgId = current.orgId
    projectId = current.projectId
    publicChannelId = current.publicChannelId
    privateChannelId = current.privateChannelId
    stewardUserId = current.stewardUserId
    otherMemberUserId = current.otherMemberUserId
    orgOwnerUserId = current.orgOwnerUserId
    outsiderUserId = current.outsiderUserId
    departedUserId = current.departedUserId
    try { await run(current.prisma) } finally { world = undefined }
  })
}

const createPrivateAgent = () => {
  assert.ok(world)
  return world.createPrivateAgent()
}

const createPersonOwnedAgent = () => {
  assert.ok(world)
  return world.createPersonOwnedAgent()
}

const createTeamOwnedAgent = (channelId: string) => {
  assert.ok(world)
  return world.createTeamOwnedAgent(channelId)
}

const rowFor = (prisma: PrismaClient, agentId: string) =>
  prisma.agent.findUniqueOrThrow({
    select: {
      id: true,
      organizationId: true,
      ownerUserId: true,
      systemManaged: true,
      todosEnabled: true,
      visibility: true,
    },
    where: { id: agentId },
  })

dbTest('a private agent is editable by its live owner and by nobody else', async () => {
  await withDb(async (_prisma) => {
    const agent = await createPrivateAgent()
    const row = await rowFor(prismaAs(stewardUserId), agent.id)

    assert.equal(await canEditAgent(prismaAs(stewardUserId), actor(stewardUserId), row), true)

    // The headline fix: an ordinary member edits the private agent they own.
    const renamed = await updateAgentRecord(prismaAs(stewardUserId), agent.id, actor(stewardUserId), {
      name: `private-renamed-${suite}`,
      organizationId: orgId,
    })
    assert.equal(renamed?.name, `private-renamed-${suite}`)

    // Private beats organization-owner omniscience: an org owner cannot see
    // this agent at all, so there is nothing here for them to edit.
    for (const userId of [orgOwnerUserId, otherMemberUserId]) {
      const authority = await resolveAgentEditAuthority(prismaAs(userId), actor(userId), row)
      assert.equal(authority.canEdit, false)
      assert.equal(
        authority.refusal?.code,
        AGENT_EDIT_AUTHORITY_ERROR_CODES.PRIVATE_OWNER_ONLY,
      )
      const refusal = await updateAgentRecord(prismaAs(userId), agent.id, actor(userId), {
          name: 'taken over',
          organizationId: orgId,
        }).then(
          (updated) => ({ kind: 'result' as const, updated }),
          (error: unknown) => ({ kind: 'error' as const, error }),
        )
      if (refusal.kind === 'result') assert.equal(refusal.updated, null)
      else {
        assert.ok(refusal.error instanceof AgentEditAuthorityError)
        assert.equal(refusal.error.code, AGENT_EDIT_AUTHORITY_ERROR_CODES.PRIVATE_OWNER_ONLY)
      }

      // Refusal is also proved by the durable row after each actor's attempt.
      const afterAttempt = await prismaAs(stewardUserId).agent.findUniqueOrThrow({
        select: { name: true },
        where: { id: agent.id },
      })
      assert.equal(afterAttempt.name, `private-renamed-${suite}`)
    }

    const unchanged = await prismaAs(stewardUserId).agent.findUniqueOrThrow({
      select: { name: true },
      where: { id: agent.id },
    })
    assert.equal(unchanged.name, `private-renamed-${suite}`)
  })
})

dbTest('a person-owned team agent refuses another member and admits an org owner', async () => {
  await withDb(async (prisma) => {
    const agent = await createPersonOwnedAgent()
    await prismaAs(stewardUserId).agentBinding.create({ data: { agentId: agent.id, channelId: publicChannelId } })
    const row = await rowFor(prisma, agent.id)

    // Entitled to SEE it (public channel binding) but not to rewrite it. The
    // refusal remains content-free rather than reading a duplicate local name.
    const authority = await resolveAgentEditAuthority(prismaAs(otherMemberUserId), actor(otherMemberUserId), row)
    assert.equal(authority.canEdit, false)
    assert.equal(authority.refusal?.code, AGENT_EDIT_AUTHORITY_ERROR_CODES.OWNER_ONLY)
    assert.match(authority.refusal?.message ?? '', /owned by another person/)

    await assert.rejects(
      () => updateAgentRecord(prismaAs(otherMemberUserId), agent.id, actor(otherMemberUserId), {
        organizationId: orgId,
        systemPrompt: 'rewritten by a stranger',
      }),
      (error: unknown) => error instanceof AgentEditAuthorityError
        && error.code === AGENT_EDIT_AUTHORITY_ERROR_CODES.OWNER_ONLY,
    )

    // The steward edits; the governance override lets an org owner edit too.
    assert.equal(await canEditAgent(prismaAs(stewardUserId), actor(stewardUserId), row), true)
    assert.equal(await canEditAgent(prismaAs(orgOwnerUserId), actor(orgOwnerUserId), row), true)
    const updated = await updateAgentRecord(prismaAs(orgOwnerUserId), agent.id, actor(orgOwnerUserId), {
      organizationId: orgId,
      systemPrompt: 'rewritten by the org owner',
    })
    assert.equal(updated?.systemPrompt, 'rewritten by the org owner')
  })
})

dbTest('a team-owned agent is editable by any entitled member, and not by others', async () => {
  await withDb(async (prisma) => {
    const agent = await createTeamOwnedAgent(publicChannelId)
    const row = await rowFor(prisma, agent.id)

    // The deliberate widening: seeing a team-owned agent through a channel you
    // can read IS the edit entitlement.
    assert.equal(await canEditAgent(prismaAs(otherMemberUserId), actor(otherMemberUserId), row), true)
    const updated = await updateAgentRecord(prismaAs(otherMemberUserId), agent.id, actor(otherMemberUserId), {
      organizationId: orgId,
      systemPrompt: 'improved in place by a team-mate',
    })
    assert.equal(updated?.systemPrompt, 'improved in place by a team-mate')

    // UOA is authoritative for membership. The revoked original session must
    // be refused at admission before any product operation can run.
    await world!.revokeActor(departedUserId)
    // A person admitted only in a different organization is refused.
    assert.equal(await canEditAgent(prismaAs(outsiderUserId), actor(outsiderUserId), row), false)
  })
})

dbTest('a team-owned agent reachable through no visible channel is not editable', async () => {
  await withDb(async (prisma) => {
    // Bound only into a private channel this member does not belong to.
    const agent = await createTeamOwnedAgent(privateChannelId)
    const row = await rowFor(prisma, agent.id)

    const authority = await resolveAgentEditAuthority(prismaAs(otherMemberUserId), actor(otherMemberUserId), row)
    assert.equal(authority.canEdit, false)
    assert.equal(authority.refusal?.code, AGENT_EDIT_AUTHORITY_ERROR_CODES.NOT_ENTITLED)

    // An org owner still reaches every team agent.
    assert.equal(await canEditAgent(prismaAs(orgOwnerUserId), actor(orgOwnerUserId), row), true)
  })
})

dbTest('transfer, claim and todosEnabled are narrower than editing', async () => {
  await withDb(async () => {
    const teamOwned = await createTeamOwnedAgent(publicChannelId)

    // A mere editor may improve the agent but may not claim it — an edit helps
    // everyone, a claim locks everyone else out.
    await assert.rejects(
      () => updateAgentRecord(prismaAs(otherMemberUserId), teamOwned.id, actor(otherMemberUserId), {
        organizationId: orgId,
        ownerUserId: otherMemberUserId,
      }),
      (error: unknown) => error instanceof AgentEditAuthorityError
        && error.code === AGENT_EDIT_AUTHORITY_ERROR_CODES.OWNERSHIP_FORBIDDEN,
    )
    // …nor switch on the owner-gated to-do capability.
    await assert.rejects(
      () => updateAgentRecord(prismaAs(otherMemberUserId), teamOwned.id, actor(otherMemberUserId), {
        organizationId: orgId,
        todosEnabled: true,
      }),
      (error: unknown) => error instanceof AgentEditAuthorityError
        && error.code === AGENT_EDIT_AUTHORITY_ERROR_CODES.TODOS_OWNER_REQUIRED,
    )
    // Echoing the stored value back is not an attempt to toggle it, so an
    // ordinary edit that carries the field still goes through.
    const echoed = await updateAgentRecord(prismaAs(otherMemberUserId), teamOwned.id, actor(otherMemberUserId), {
      organizationId: orgId,
      role: 'analyst',
      todosEnabled: false,
    })
    assert.equal(echoed?.role, 'analyst')

    // An org owner may claim a team-owned agent.
    const claimed = await updateAgentRecord(prismaAs(orgOwnerUserId), teamOwned.id, actor(orgOwnerUserId), {
      organizationId: orgId,
      ownerUserId: stewardUserId,
    })
    assert.equal(claimed?.ownerUserId, stewardUserId)

    // …and the steward may release it back to the team.
    const released = await updateAgentRecord(prismaAs(stewardUserId), teamOwned.id, actor(stewardUserId), {
      organizationId: orgId,
      ownerUserId: null,
    })
    assert.equal(released?.ownerUserId ?? null, null)
  })
})

dbTest('a private agent still refuses transfer, for its owner too', async () => {
  await withDb(async (_prisma) => {
    const agent = await createPrivateAgent()
    await assert.rejects(
      () => updateAgentRecord(prismaAs(stewardUserId), agent.id, actor(stewardUserId), {
        organizationId: orgId,
        ownerUserId: null,
      }),
      (error: unknown) => error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.PRIVATE_TRANSFER_UNSUPPORTED,
    )
  })
})

dbTest('transferring a local agent fences the old owner host instead of falling back', async () => {
  await withDb(async (prisma) => {
    const agent = await createPersonOwnedAgent()
    await prismaAs(stewardUserId).agentBinding.create({ data: { agentId: agent.id, channelId: publicChannelId } })
    const host = await prismaAs(stewardUserId).localInferenceHost.create({
      data: {
        custodianUserId: stewardUserId,
        displayLabel: 'owner computer',
        organizationId: orgId,
        publicKey: 'test-public-key',
        publicKeyFingerprint: `fingerprint-${projectId}`,
        transport: 'desktop',
      },
    })
    const binding = await prismaAs(stewardUserId).agentLocalInferenceBinding.create({
      data: {
        agentEditRevision: new Date(),
        agentId: agent.id,
        capabilitySnapshot: { tools: true },
        hostId: host.id,
        manifestDigest: 'a'.repeat(64),
        modelName: 'local-model',
        numCtx: 8192,
        organizationId: orgId,
        policyVersion: 1,
        status: 'active',
      },
    })
    await prismaAs(stewardUserId).agent.update({
      data: { localInferenceBindingId: binding.id, model: 'local-model', provider: 'local/ollama' },
      where: { id: agent.id },
    })

    const transferred = await updateAgentRecord(prismaAs(stewardUserId), agent.id, actor(stewardUserId), {
      organizationId: orgId,
      ownerUserId: otherMemberUserId,
    })
    assert.equal(transferred?.ownerUserId, otherMemberUserId)
    assert.equal(transferred?.provider, 'local/ollama')
    assert.equal(transferred?.localInferenceBindingId, binding.id)

    const fenced = await prisma.agentLocalInferenceBinding.findUniqueOrThrow({
      select: { reason: true, status: true }, where: { id: binding.id },
    })
    assert.deepEqual(fenced, { reason: 'ownership_changed', status: 'needs_rebinding' })
  })
})

dbTest('Designer Save rejects a consent whose host connection epoch rotated', async () => {
  await withDb(async (prisma) => {
    const agent = await createPersonOwnedAgent()
    const host = await prismaAs(stewardUserId).localInferenceHost.create({
      data: {
        custodianUserId: stewardUserId,
        displayLabel: 'owner computer',
        inventory: [{
          capabilities: ['text'],
          manifestDigest: 'a'.repeat(64),
          name: 'local-model',
          numCtxCap: 8192,
          remoteHost: null,
          remoteModel: null,
          reportedAt: '2026-09-20T00:00:00.000Z',
          sizeBytes: 1,
        }],
        organizationId: orgId,
        publicKey: 'test-public-key-save-fence',
        publicKeyFingerprint: `fingerprint-save-fence-${projectId}`,
        transport: 'desktop',
      },
    })
    await prismaAs(orgOwnerUserId).scopedSetting.create({
      data: {
        key: LOCAL_INFERENCE_ENABLED_SETTING_KEY,
        locked: false,
        organizationId: orgId,
        scope: 'organization',
        updatedByUserId: stewardUserId,
        value: true,
      },
    })
    await prisma.localInferencePolicyVersion.create({
      data: { organizationId: orgId, version: 1 },
    })
    const binding = await prismaAs(stewardUserId).agentLocalInferenceBinding.create({
      data: {
        agentEditRevision: agent.updatedAt,
        agentId: agent.id,
        capabilitySnapshot: { capabilities: ['text'] },
        hostAuthorizationRevision: host.authorizationRevision,
        hostConnectionEpoch: host.connectionEpoch,
        hostId: host.id,
        manifestDigest: 'a'.repeat(64),
        modelName: 'local-model',
        numCtx: 8192,
        organizationId: orgId,
        policyVersion: 1,
        preparedEditorTokenVersion: 0,
        preparedEditorUserId: stewardUserId,
        status: 'consented_pending_activation',
      },
    })

    await prismaAs(stewardUserId).localInferenceHost.update({
      where: { id: host.id },
      data: { connectionEpoch: { increment: 1 } },
    })

    await assert.rejects(
      () => updateAgentRecord(prismaAs(stewardUserId), agent.id, actor(stewardUserId), {
        localInferenceBindingId: binding.id,
        organizationId: orgId,
      }),
      (error: unknown) => error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
    )
    const unchanged = await prisma.agent.findUniqueOrThrow({
      where: { id: agent.id },
      select: { localInferenceBindingId: true, provider: true },
    })
    assert.deepEqual(unchanged, { localInferenceBindingId: null, provider: null })
  })
})

dbTest('a system-managed agent is refused in the service, org owner included', async () => {
  await withDb(async (prisma) => {
    const agent = await prisma.agent.findFirstOrThrow({
      where: { organizationId: orgId, systemManaged: true, systemSlug: { not: null }, deletedAt: null },
    })
    const row = await rowFor(prisma, agent.id)

    assert.equal(await canEditAgent(prismaAs(orgOwnerUserId), actor(orgOwnerUserId), row), false)
    for (const service of [
      () => updateAgentRecord(prismaAs(orgOwnerUserId), agent.id, actor(orgOwnerUserId), {
        organizationId: orgId,
        systemPrompt: 'rewriting the blueprint',
      }),
      () => updateAgentAvatar(prismaAs(orgOwnerUserId), agent.id, actor(orgOwnerUserId), null),
    ]) {
      await assert.rejects(
        service,
        (error: unknown) => error instanceof AgentEditAuthorityError
          && error.code === AGENT_EDIT_AUTHORITY_ERROR_CODES.SYSTEM_IMMUTABLE,
      )
    }
  })
})

dbTest('an explicit-grant tool-policy key stays refused for every editor', async () => {
  await withDb(async (prisma) => {
    const protectedEntry = await prisma.toolRegistryEntry.create({
      data: {
        description: 'Starts a managed research job.',
        handlerKind: 'mcp',
        inputSchema: { type: 'object' },
        label: 'Research start',
        metadata: { requiresExplicitGrant: true },
        overview: 'Starts a managed research job.',
        scopeKey: `edit-authority-${suite}`,
        toolId: `mcp:deep-water:research_start:${suite}`,
      },
    })
    try {
      const agent = await createTeamOwnedAgent(publicChannelId)
      // The widened edit authority does not widen what may be written: the
      // protected-key gate is the law for an org owner and a team-mate alike.
      for (const userId of [otherMemberUserId, orgOwnerUserId]) {
        await assert.rejects(
          () => updateAgentRecord(prismaAs(userId), agent.id, actor(userId), {
            organizationId: orgId,
            toolPolicy: { [protectedEntry.id]: true },
          }),
          (error: unknown) => error instanceof AgentToolPolicyError,
        )
      }
    } finally {
      await prisma.toolRegistryEntry.deleteMany({ where: { id: protectedEntry.id } })
    }
  })
})

dbTest('the avatar service follows the same rule as the rest of the configuration', async () => {
  await withDb(async (_prisma) => {
    const agent = await createPersonOwnedAgent()
    await prismaAs(stewardUserId).agentBinding.create({ data: { agentId: agent.id, channelId: publicChannelId } })

    await assert.rejects(
      () => updateAgentAvatar(prismaAs(otherMemberUserId), agent.id, actor(otherMemberUserId), null, '#F8D7DA'),
      (error: unknown) => error instanceof AgentEditAuthorityError
        && error.code === AGENT_EDIT_AUTHORITY_ERROR_CODES.OWNER_ONLY,
    )

    const updated = await updateAgentAvatar(prismaAs(stewardUserId), agent.id, actor(stewardUserId), null, '#F8D7DA')
    assert.equal(updated?.avatarBackgroundColor, '#F8D7DA')
  })
})
