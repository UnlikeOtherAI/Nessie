import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import {
  PENDING_APPROVALS_PER_REQUESTER,
  resolveApprovalRequest,
} from '../src/services/approvals.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'

// "Agents draft; only a human may publish" is a rule this product enforces for
// its own agents by refusing an agent actor outright. A paired MCP credential
// resolves as the *human* who approved it, so that refusal cannot catch it —
// the rule would be walked past by exactly the caller it was written for.
//
// It used to be answered with a `documents_publish` scope, ticked once at
// pairing time. These pin the answer that replaced it: publishing opens an
// approval, the draft stays a draft until a person says otherwise, and the one
// person allowed to say so is the one whose account the credential borrows.
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const tool = (name: string) => {
  const found = nessieMcpTools().find((candidate) => candidate.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

type Seed = {
  credentialId: string
  organizationId: string
  projectId: string
  spaceId: string
  userId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `pub ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const user = await prisma.user.create({
    data: { displayName: 'Author', email: `pub-${randomUUID()}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: org.id, role: 'owner', userId: user.id },
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: user.id,
      name: 'Handbook',
      organizationId: org.id,
      projectId: project.id,
      visibility: 'organization',
    },
  })
  // A real credential row: the approval carries an FK to it, so a fake id would
  // fail at the write rather than at the assertion that matters.
  const credential = await prisma.agentAccessCredential.create({
    data: {
      expiresAt: new Date(Date.now() + 86_400_000),
      label: 'Claude Code',
      organizationId: org.id,
      projectId: project.id,
      scopes: ['documents_read', 'documents_write'],
      tokenHash: randomUUID(),
      tokenPrefix: 'nag1_test',
      tokenVersion: 0,
      userId: user.id,
    },
  })
  return {
    credentialId: credential.id,
    organizationId: org.id,
    projectId: project.id,
    spaceId: space.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, s: Seed) => {
  // A team's channel root names its team; let go of it before the team goes.
  await prisma.project.updateMany({ where: { organizationId: s.organizationId }, data: { teamId: null } })
  await prisma.organization.delete({ where: { id: s.organizationId } })
  await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
  await prisma.$disconnect()
}

const contextFor = (prisma: PrismaClient, s: Seed): McpToolContext => ({
  actorContext: AuthorizedActionContextSchema.parse({
    // The credential marker is what the verifier puts here on a real call, and
    // it is what the tool pins the approval to.
    actionContext: { agentCredentialId: s.credentialId, requestId: randomUUID() },
    actor: { actorId: s.userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId },
  }),
  encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-publish-encryption-root' } },
  checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
  getTask: async () => null,
  isProjectAccessibleToActor: async () => true,
  knowledge: {
    // A bypass viewer carries no disclosure viewer, so production's version
    // filter returns every page for it; the fake says the same.
    buildDisclosureViewer: () => null,
    buildViewer: async () => ({
      bypass: true,
      userId: s.userId,
      visibleAgentIds: new Set<string>(),
    }) as never,
    filterReadablePages: async (_viewer, pages) => [...pages],
    provider: createNativeKnowledgeProvider(prisma, {}),
  },
  prisma,
  scopes: ['documents_read', 'documents_write'],
})

runDatabaseTest('publishing opens an approval and leaves the draft a draft', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(prisma, s)
    const created = await tool('nessie_doc_create').run(context, {
      spaceId: s.spaceId,
      title: 'Draft',
    }) as { page: { id: string; status: string } }
    assert.equal(created.page.status, 'draft')

    const asked = await tool('nessie_doc_publish').run(context, {
      pageId: created.page.id,
    }) as { approvalId?: string; error?: string; status?: string }

    assert.equal(asked.error, undefined, `publish request failed: ${asked.error}`)
    assert.equal(asked.status, 'awaiting_approval')
    assert.ok(asked.approvalId, 'an approval id must come back for the agent to report')

    const stored = await prisma.knowledgePage.findUniqueOrThrow({
      select: { status: true },
      where: { id: created.page.id },
    })
    assert.equal(stored.status, 'draft', 'nothing may be published without a person')

    const approval = await prisma.approvalRequest.findUniqueOrThrow({
      where: { id: asked.approvalId as string },
    })
    assert.equal(approval.action, 'knowledge.page.publish')
    assert.equal(approval.status, 'pending')
    // The two halves of the one-of, and the pin.
    assert.equal(approval.agentId, null, 'a credential request has no Agent row')
    assert.equal(approval.agentAccessCredentialId, s.credentialId)
    assert.equal(
      approval.requiredApproverUserId,
      s.userId,
      'only the person whose account was borrowed may answer',
    )
    // Never the human: `resolveApprovalRequest` refuses a requester who answers
    // their own request, so naming them here would make the one person allowed
    // to decide the one person who cannot.
    assert.equal(approval.requesterId, s.credentialId)
  } finally {
    await cleanup(prisma, s)
  }
})

runDatabaseTest('asking twice for the same draft returns the request already open', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(prisma, s)
    const created = await tool('nessie_doc_create').run(context, {
      spaceId: s.spaceId,
      title: 'Polled',
    }) as { page: { id: string } }

    const first = await tool('nessie_doc_publish').run(context, {
      pageId: created.page.id,
    }) as { approvalId?: string }
    const second = await tool('nessie_doc_publish').run(context, {
      pageId: created.page.id,
    }) as { approvalId?: string }

    assert.equal(second.approvalId, first.approvalId, 'a polling agent must not stack requests')
    const count = await prisma.approvalRequest.count({
      where: { action: 'knowledge.page.publish', organizationId: s.organizationId },
    })
    assert.equal(count, 1, 'exactly one approval for one draft')
  } finally {
    await cleanup(prisma, s)
  }
})

runDatabaseTest('the borrowed account can approve, and that publishes', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(prisma, s)
    const created = await tool('nessie_doc_create').run(context, {
      spaceId: s.spaceId,
      title: 'Ready',
    }) as { page: { id: string } }
    const asked = await tool('nessie_doc_publish').run(context, {
      pageId: created.page.id,
    }) as { approvalId: string }

    // The subtle half of the design. This person is the actor the credential
    // acts as, so if the approval had named *them* as requester the self-
    // approval guard would refuse here and the draft could never be published
    // by the only person entitled to publish it.
    const resolved = await resolveApprovalRequest(
      prisma,
      asked.approvalId,
      AuthorizedActionContextSchema.parse({
        actionContext: { requestId: randomUUID() },
        actor: { actorId: s.userId, actorType: 'user', roles: ['owner'] },
        tenant: { organizationId: s.organizationId, projectId: s.projectId },
      }),
      'approved',
    )
    assert.ok(resolved && !('error' in resolved && resolved.error), 'the owner must be able to approve')

    const stored = await prisma.knowledgePage.findUniqueOrThrow({
      select: { status: true },
      where: { id: created.page.id },
    })
    assert.equal(stored.status, 'published')
  } finally {
    await cleanup(prisma, s)
  }
})

runDatabaseTest('a credential with no document grant cannot even ask', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const writer = contextFor(prisma, s)
    const created = await tool('nessie_doc_create').run(writer, {
      spaceId: s.spaceId,
      title: 'Not yours to ask about',
    }) as { page: { id: string } }

    // Asking is not free: it reads the page, learns whether it is reachable,
    // and puts a decision in front of a person. A boards-only credential holds
    // no grant that covers any of that.
    const boardsOnly: McpToolContext = { ...writer, scopes: ['boards_read'] }
    const refused = await tool('nessie_doc_publish').run(boardsOnly, {
      pageId: created.page.id,
    }).catch((error: unknown) => error)
    assert.ok(refused instanceof McpScopeError, 'a missing document scope must refuse')
    assert.equal(refused.required, 'documents_write')

    const count = await prisma.approvalRequest.count({
      where: { action: 'knowledge.page.publish', organizationId: s.organizationId },
    })
    assert.equal(count, 0, 'a refused caller must open nothing')
  } finally {
    await cleanup(prisma, s)
  }
})

runDatabaseTest('concurrent asks for one draft converge on a single approval', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(prisma, s)
    const created = await tool('nessie_doc_create').run(context, {
      spaceId: s.spaceId,
      title: 'Raced',
    }) as { page: { id: string } }

    // Honest scope: this pins the observable behaviour — two overlapping asks
    // yield one decision — and it does NOT prove the advisory lock in
    // `createApprovalRequestOnce` is what produces it. Neutralising that lock
    // leaves this test green, with one client or with two: the window between
    // the read and the write is too narrow to lose without artificial
    // synchronisation, and a barrier wedged into the service to widen it would
    // be test scaffolding in production code. The lock is still right — two
    // replicas are not two connections in one process — but the reader should
    // know this is a regression guard on the outcome, not evidence of the
    // mechanism.
    //
    // Two clients rather than one anyway: separate connections are the closer
    // model of two replicas, and cost nothing.
    const other = new PrismaClient()
    const contextB: McpToolContext = {
      ...contextFor(other, s),
      knowledge: {
        buildDisclosureViewer: () => null,
        buildViewer: async () => ({
          bypass: true,
          userId: s.userId,
          visibleAgentIds: new Set<string>(),
        }) as never,
        filterReadablePages: async (_viewer, pages) => [...pages],
        provider: createNativeKnowledgeProvider(other, {}),
      },
    }
    const [first, second] = await Promise.all([
      tool('nessie_doc_publish').run(context, { pageId: created.page.id }),
      tool('nessie_doc_publish').run(contextB, { pageId: created.page.id }),
    ]).finally(() => other.$disconnect()) as { approvalId?: string }[]

    assert.equal(first.approvalId, second.approvalId, 'a race must not open two decisions')
    const count = await prisma.approvalRequest.count({
      where: { action: 'knowledge.page.publish', organizationId: s.organizationId },
    })
    assert.equal(count, 1, 'exactly one approval survived the race')
  } finally {
    await cleanup(prisma, s)
  }
})

runDatabaseTest('nobody but the borrowed account can answer, not even another owner', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(prisma, s)
    const created = await tool('nessie_doc_create').run(context, {
      spaceId: s.spaceId,
      title: 'Someone else\'s call',
    }) as { page: { id: string } }
    const asked = await tool('nessie_doc_publish').run(context, {
      pageId: created.page.id,
    }) as { approvalId: string }

    // The pin is the branch's central security property and had no test: a
    // colleague must not be able to authorise something done in somebody else's
    // name. A second OWNER is the strongest case — org-wide visibility would
    // otherwise reach them.
    const colleague = await prisma.user.create({
      data: { displayName: 'Colleague', email: `col-${randomUUID()}@example.test` },
    })
    await prisma.organizationMember.create({
      data: { organizationId: s.organizationId, role: 'owner', userId: colleague.id },
    })

    const refused = await resolveApprovalRequest(
      prisma,
      asked.approvalId,
      AuthorizedActionContextSchema.parse({
        actionContext: { requestId: randomUUID() },
        actor: { actorId: colleague.id, actorType: 'user', roles: ['owner'] },
        tenant: { organizationId: s.organizationId, projectId: s.projectId },
      }),
      'approved',
    )
    // A pinned approval is invisible to everyone but its approver, so this
    // reads as "not found" rather than "forbidden" — which is the right shape:
    // the request's reason and context are not theirs to read either.
    assert.equal(refused, null, 'a colleague must not be able to resolve this')

    const stored = await prisma.knowledgePage.findUniqueOrThrow({
      select: { status: true },
      where: { id: created.page.id },
    })
    assert.equal(stored.status, 'draft', 'and nothing may have been published')
  } finally {
    await cleanup(prisma, s)
  }
})

runDatabaseTest('a requester at the pending ceiling is refused, not queued', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(prisma, s)
    // Dedupe keys on the draft *version*, so editing and asking again is a
    // genuinely new question every time — which is how one agent left 25
    // requests standing before this ceiling existed.
    const opened: string[] = []
    let refusal: string | undefined
    for (let attempt = 0; attempt < PENDING_APPROVALS_PER_REQUESTER + 2; attempt += 1) {
      const page = await tool('nessie_doc_create').run(context, {
        spaceId: s.spaceId,
        title: `Draft ${attempt}`,
      }) as { page: { id: string } }
      const asked = await tool('nessie_doc_publish').run(context, {
        pageId: page.page.id,
      }) as { approvalId?: string; error?: string }
      if (asked.approvalId) opened.push(asked.approvalId)
      if (asked.error) refusal = asked.error
    }

    assert.equal(opened.length, PENDING_APPROVALS_PER_REQUESTER)
    assert.match(String(refusal), /already .* waiting for a person/i)

    const count = await prisma.approvalRequest.count({
      where: { action: 'knowledge.page.publish', organizationId: s.organizationId },
    })
    assert.equal(count, PENDING_APPROVALS_PER_REQUESTER, 'the ceiling holds in the database')
  } finally {
    await cleanup(prisma, s)
  }
})

runDatabaseTest('a policy refusal stops the request being opened at all', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(prisma, s)
    const created = await tool('nessie_doc_create').run(context, {
      spaceId: s.spaceId,
      title: 'Gated',
    }) as { page: { id: string } }

    // The approval answers "did a person decide to publish this". It is not a
    // way around "may this account publish here at all", which the policy
    // engine still owns.
    const denied: McpToolContext = {
      ...context,
      checkPolicy: async () => ({ allowed: false, reasonCode: 'NO_MATCHING_ALLOW' }),
    }
    const refused = await tool('nessie_doc_publish').run(denied, {
      pageId: created.page.id,
    }) as { error?: string }
    assert.match(String(refused.error), /denied/i)

    const count = await prisma.approvalRequest.count({
      where: { action: 'knowledge.page.publish', organizationId: s.organizationId },
    })
    assert.equal(count, 0, 'a denied caller must not be able to fill an Approvals page')
  } finally {
    await cleanup(prisma, s)
  }
})

/**
 * A paired credential has no channel, so the card that is now the only way to
 * answer an approval has to be put somewhere. That somewhere is the assistant
 * conversation of the person whose account the credential borrowed — and the
 * durable alert is pointed at it, because before the approvals page went away
 * an alert with no channel linked to that page instead.
 */
runDatabaseTest('a paired agent\'s request is answerable in the borrowed account\'s assistant', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const team = await prisma.team.create({
      data: { name: `pub-team-${randomUUID()}`, projectId: s.projectId },
    })
    // A member of that team, with the organisation's assistant: the copy goes
    // only to a member, in their conversation with it in that team.
    await prisma.teamMember.create({ data: { teamId: team.id, userId: s.userId } })
    await prisma.agent.create({
      data: {
        agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user', name: 'Personal Assistant',
        organizationId: s.organizationId, role: 'assistant', surfacePolicy: 'dm_only', systemManaged: true,
      },
    })
    const assistant = await prisma.channel.create({
      data: {
        dmKey: `pa:${s.organizationId}:${s.userId}:${team.id}`,
        label: 'Personal Assistant',
        members: { create: [{ userId: s.userId }] },
        organizationId: s.organizationId,
        projectId: s.projectId,
        systemChannelType: 'personal_assistant',
        teamId: team.id,
        type: 'dm',
        visibility: 'private',
      },
    })
    await prisma.thread.create({ data: { channelId: assistant.id, title: 'General' } })

    // The credential was paired in that team, so its assistant there answers.
    const base = contextFor(prisma, s)
    const context = {
      ...base,
      actorContext: AuthorizedActionContextSchema.parse({
        ...base.actorContext, tenant: { ...base.actorContext.tenant, teamId: team.id },
      }),
    }
    const created = await tool('nessie_doc_create').run(context, {
      spaceId: s.spaceId,
      title: 'Draft',
    }) as { page: { id: string } }
    const asked = await tool('nessie_doc_publish').run(context, {
      pageId: created.page.id,
    }) as { approvalId?: string }
    assert.ok(asked.approvalId)

    const card = await prisma.message.findFirstOrThrow({
      select: { metadata: true, thread: { select: { channelId: true } } },
      where: {
        metadata: { equals: asked.approvalId, path: ['approvalGate', 'approvalId'] },
      },
    })
    assert.equal(card.thread.channelId, assistant.id)
    const gate = (card.metadata as Record<string, Record<string, unknown>>)['approvalGate']
    assert.equal(gate?.['action'], 'knowledge.page.publish')
    assert.equal(gate?.['status'], 'pending')

    // The bell has somewhere to go, which is what the page used to be for.
    const alert = await prisma.userAlert.findFirstOrThrow({
      select: { channelId: true },
      where: { approvalRequestId: asked.approvalId as string },
    })
    assert.equal(alert.channelId, assistant.id)
  } finally {
    await cleanup(prisma, s)
  }
})
