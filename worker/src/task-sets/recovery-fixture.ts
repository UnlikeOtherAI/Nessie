import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { TaskSet } from '@prisma/client'
import { taskSetJson } from '@nessie/team-admin'
import { originalTaskSetFixture } from './original-task-set-fixture.js'

/** Original selected Team with independent callback transactions; no test registration. */
export const seedTaskSetRecoveryFixture = async (t: TestContext) => {
  const f = await originalTaskSetFixture(t)
  const { prisma, organization, user, team, project, channel, agent, actor } = f
  const second = prisma
  const create = async (options: Partial<Pick<TaskSet, 'capacityKey' | 'maxParallelRequests' | 'maxAttempts'>> = {}) => {
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const set = await prisma.taskSet.create({ data: {
      organizationId: organization.id, teamId: team.id, ownerUserId: user.id,
      name: 'Fixture', objective: 'Enrich one item', instructions: 'Return JSON',
      executionAgentId: agent.id, executionThreadId: thread.id,
      processor: { provider: 'openai', model: 'fixture' }, capacityKey: randomUUID(), output: { kind: 'journal' },
      launchOrigin: taskSetJson(actor), disclosure: { classified: true, basisScopes: [], disclosureSources: [] },
      status: 'running', inputClosedAt: new Date(), nextAttemptAt: new Date(Date.now() - 1_000), totalItems: 2, ...options,
    } })
    const one = await prisma.taskSetItem.create({ data: {
      taskSetId: set.id, sequence: 1, clientKey: 'first', prompt: 'Summarize', input: { row: 1 },
      disclosure: taskSetJson(set.disclosure),
    } })
    await prisma.taskSetItem.create({ data: {
      taskSetId: set.id, sequence: 2, clientKey: 'second', prompt: 'Use prior result', input: { row: 2 },
      dependencies: [one.id], disclosure: taskSetJson(set.disclosure),
    } })
    return set
  }
  return { ...f, prisma, second, create, user, organization, project, team, channel, agent, actor }
}
