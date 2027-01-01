import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { devT3Connection } from '@nessie/mcp-manage'
import { workflowStarter } from '@nessie/schemas'
import { encryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'
import { launchTicketThread } from '../../src/run/dev-ticket-launch.js'
import { reconcilePublication, type Request } from '../../src/run/dev-ticket-pull-request.js'
import type { WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import { pullRequestMarker, readWriter } from '../../src/run/dev-ticket-writer.js'
import { accountSample } from './dev-verified-host.js'
import type { createMockHost } from './dev-ticket-migration-host.js'
import { newTask, ticketWorkToolContext, type seedTicketWork } from './ticket-work-fixture.js'

type Host = ReturnType<typeof createMockHost>
type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Ctx = ReturnType<typeof ticketWorkToolContext>

/** Exercises launchTicketThread end-to-end for unpublished same-Computer pinning,
 * IE-33 self-opened stock PR discovery + peer redirect/transfer, and unresolved-launch retries. */
export async function checkStockLaunchRecovery(base: Ctx, seed: Seed, a: Host, b: Host,
  connect: typeof devT3Connection, routes: WorkspaceReader, first: string, next: string,
  choiceId: (id: string, provider: string) => string) {
  const { prisma: db } = base
  const [envA, envB] = await Promise.all([
    db.devEnvironment.findUniqueOrThrow({ where: { id: first } }),
    db.devEnvironment.findUniqueOrThrow({ where: { id: next } }),
  ])
  const savedHosts = await db.executor.findMany({
    where: { id: { in: [envA.machineId!, envB.machineId!] } },
    select: { id: true, monitorCiphertext: true, devMonitorCiphertext: true, monitorObservedAt: true },
  })
  const setCpu = async (machineId: string, remoteEnvId: string, cpu: number) => {
    const at = new Date()
    const capturedAt = at.toISOString()
    const { reading, data } = accountSample(remoteEnvId, at)
    await db.executor.update({
      where: { id: machineId },
      data: {
        ...data([reading('codex', 75)]), monitorObservedAt: at, lastSeenAt: at,
        monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
          capturedAt, cpu, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30, cores: 8,
          os: 'linux', processor: 'fixture', gpu: null, history: [], processes: [], diskUsedBytes: null,
          diskTotalBytes: null, uptimeSeconds: 20, subscriptions: [],
        }),
      },
    })
  }
  const makeTicket = async () => {
    const { organizationId, projectId, agentId, triggerId } = seed
    const task = await newTask(db, seed)
    await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: agentId, status: 'in_progress' } })
    const thread = await db.thread.create({ data: { channelId: seed.channelId, agentId } })
    const work = await db.agentTicketWork.create({
      data: { organizationId, agentId, projectId, taskId: task.id, threadId: thread.id,
        status: 'active', triggerId, startedByUserId: seed.editorId },
    })
    const ctx = ticketWorkToolContext(db, seed, work)
    ctx.run.id = (await db.run.create({ data: { agentId, threadId: thread.id, status: 'running',
      ticketWorkId: work.id, triggerId } })).id
    ctx.executorCommandEncryptionSecret = base.executorCommandEncryptionSecret
    ctx.mcpSecrets = base.mcpSecrets
    ctx.resolvedBuiltinToolIds = new Set(['dev_thread_start'])
    const firstLaunch = await launchTicketThread(ctx, {
      taskId: task.id, environmentId: first, t3ProjectId: 'proj-a', requestKey: randomUUID(),
      title: 'Original stock launch', message: 'Implement.', role: 'implementer',
      workspaceStrategy: { type: 'worktree' },
      modelSelection: { choiceId: choiceId(first, 'codex'), model: 'gpt-5', effort: 'medium', pinAccount: true },
      selectionReason: 'Start on first Computer.',
    }, connect, routes)
    assert.ok('sessionId' in firstLaunch && typeof firstLaunch.sessionId === 'string')
    const writer = (await readWriter(db, firstLaunch.sessionId))!
    const t = a.threads.get(writer.sessionId!)!
    Object.assign(t, { archived: true, status: 'completed', activeRunId: null })
    await db.devTicketWriter.update({ where: { id: writer.id },
      data: { withdrawnAt: new Date(), releasedAt: new Date(), worktree: t.worktreePath } })
    await db.devThreadLink.update({ where: { id: writer.id }, data: { state: 'closed', fencedAt: new Date() } })
    return { task, work, ctx, writer: (await readWriter(db, writer.id))! }
  }
  const makeHost = (branch: string, marker: string, getVisible: () => boolean) => {
    const sha = 'c'.repeat(40)
    const repo = { id: 4201, full_name: 'acme/app' }
    const url = 'https://github.com/acme/app/pull/43'
    const request: Request = async (path, post) => {
      assert.equal(post, undefined)
      if (path === '/user') return { login: 'ticket-bot' }
      const rest = path.slice('/repositories/4201'.length)
      if (!rest) return repo
      if (rest === '/branches/' + encodeURIComponent(branch)) {
        return getVisible() ? { name: branch, commit: { sha } } : null
      }
      if (rest.startsWith('/pulls?')) {
        return getVisible() && new URL('https://fixture.example' + path).searchParams.get('page') === '1'
          ? [{ number: 43, head: { ref: branch, repo } }] : []
      }
      assert.equal(rest, '/pulls/43')
      return { number: 43, html_url: url, user: { login: 'ticket-bot' }, body: marker, state: 'open', merged: false,
        base: { repo, ref: 'main' }, head: { repo, ref: branch, sha } }
    }
    return { host: async () => request, sha, url }
  }
  const createdLinks: Array<{ id: string; host: Host }> = []
  try {
    await setCpu(envA.machineId!, envA.remoteEnvironmentId!, 96)
    await setCpu(envB.machineId!, envB.remoteEnvironmentId!, 10)
    // 1. Local-only released writer with no PR: stays pinned to first Computer (no prefer_available_computer redirect).
    const localOnly = await makeTicket()
    const noPr = makeHost(localOnly.writer.branch, pullRequestMarker(localOnly.writer), () => false)
    const stayed = await launchTicketThread({ ...localOnly.ctx, runContext: undefined }, {
      taskId: localOnly.task.id, environmentId: first, t3ProjectId: 'proj-a', requestKey: randomUUID(),
      title: 'Continue local work', message: 'Resume.', role: 'implementer', workspaceStrategy: { type: 'worktree' },
      modelSelection: { choiceId: choiceId(first, 'codex'), model: 'gpt-5', effort: 'medium' },
      selectionReason: 'Continue local branch.',
    }, connect, routes, noPr.host)
    assert.ok('sessionId' in stayed && typeof stayed.sessionId === 'string')
    createdLinks.push({ id: stayed.sessionId, host: a })
    assert.equal((await readWriter(db, stayed.sessionId))!.machineId, envA.machineId)

    // 2. IE-33 scenario: self-opened stock PR #43 discovered on first Computer -> redirects to idle peer -> transfers!
    const ie33 = await makeTicket()
    const pr43 = makeHost(ie33.writer.branch, pullRequestMarker(ie33.writer), () => true)
    await assert.rejects(launchTicketThread({ ...ie33.ctx, runContext: undefined }, {
      taskId: ie33.task.id, environmentId: first, t3ProjectId: 'proj-a', requestKey: randomUUID(),
      title: 'Resume PR #43', message: 'Fix findings.', role: 'implementer', workspaceStrategy: { type: 'worktree' },
      modelSelection: { choiceId: choiceId(first, 'codex'), model: 'gpt-5', effort: 'medium' },
      selectionReason: 'Resume.',
    }, connect, routes, pr43.host), (error: Error) => {
      const parsed = JSON.parse(error.message)
      assert.equal(parsed.reason, 'prefer_available_computer')
      assert.equal(parsed.environmentId, next)
      return true
    })
    assert.equal((await readWriter(db, ie33.writer.id))!.prNumber, 43)
    assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: ie33.work.id } })).pullRequestUrl, pr43.url)
    const transferred = await launchTicketThread({ ...ie33.ctx, runContext: undefined }, {
      taskId: ie33.task.id, environmentId: next, t3ProjectId: 'proj-b', requestKey: randomUUID(),
      title: 'Resume PR #43 on peer', message: 'Fix findings.', role: 'implementer',
      workspaceStrategy: { type: 'worktree' },
      modelSelection: { choiceId: choiceId(next, 'codex'), model: 'gpt-5', effort: 'medium' },
      selectionReason: 'Follow peer redirect.',
    }, connect, routes, pr43.host)
    assert.ok('sessionId' in transferred && typeof transferred.sessionId === 'string')
    createdLinks.push({ id: transferred.sessionId, host: b })
    const peerWriter = (await readWriter(db, transferred.sessionId))!
    assert.equal(peerWriter.machineId, envB.machineId)
    assert.equal(peerWriter.intent.transfer?.number, 43)
    assert.equal(peerWriter.intent.transfer?.marker, ie33.writer.id)
    assert.equal(peerWriter.intent.transfer?.head, pr43.sha)
    assert.ok(b.threads.has(peerWriter.sessionId!))

    // 3. Retrying an unresolved launch (prior set) skips stock discovery so its transfer receipt stays stable.
    const retryCase = await makeTicket()
    let visible = false
    const toggleHost = makeHost(retryCase.writer.branch, pullRequestMarker(retryCase.writer), () => visible)
    const retryKey = randomUUID()
    let failOnce = true
    const flakyConnect: typeof devT3Connection = async (...args) => {
      const res = await connect(...args)
      const origLaunch = res.client.launch.bind(res.client)
      return {
        ...res,
        client: Object.assign(Object.create(Object.getPrototypeOf(res.client)), res.client, {
          launch: async (...launchArgs: Parameters<typeof origLaunch>) => {
            if (failOnce) {
              failOnce = false
              throw new Error('transient launch drop')
            }
            return origLaunch(...launchArgs)
          },
        }),
      }
    }
    const retryArgs = {
      taskId: retryCase.task.id, environmentId: first, t3ProjectId: 'proj-a', requestKey: retryKey,
      title: 'Retry launch', message: 'Resume.', role: 'implementer', workspaceStrategy: { type: 'worktree' },
      modelSelection: { choiceId: choiceId(first, 'codex'), model: 'gpt-5', effort: 'medium' },
      selectionReason: 'Resume.',
    }
    await assert.rejects(launchTicketThread({ ...retryCase.ctx, runContext: undefined }, retryArgs,
      flakyConnect, routes, toggleHost.host), /transient launch drop/)
    visible = true
    const retried = await launchTicketThread({ ...retryCase.ctx, runContext: undefined }, retryArgs,
      flakyConnect, routes, toggleHost.host)
    assert.ok('sessionId' in retried && typeof retried.sessionId === 'string')
    createdLinks.push({ id: retried.sessionId, host: a })
    assert.equal((await readWriter(db, retried.sessionId))!.intent.transfer, undefined)

    // 4. Work-unit writer backfill locks tasks -> agent_ticket_work -> workflow_work_units and backfills work_unit.
    const unitCase = await makeTicket()
    const unitPr = makeHost(unitCase.writer.branch, pullRequestMarker(unitCase.writer), () => true)
    const rollback = new Error('rollback work-unit stock recovery')
    await assert.rejects(db.$transaction(async tx => {
      const graph = JSON.parse(JSON.stringify(workflowStarter('Blank')))
      const def = await tx.workflowDefinition.create({
        data: { name: 'Stock PR unit recovery', organizationId: seed.organizationId, teamId: seed.teamId, graph },
      })
      const rev = await tx.workflowRevision.create({ data: { definitionId: def.id, version: 1, graph } })
      const inst = await tx.workflowInstallationV2.create({ data: { revisionId: rev.id } })
      const wfRun = await tx.workflowRunV2.create({
        data: { delegatedActorId: seed.editorId, taskId: unitCase.task.id, installationId: inst.id,
          revisionId: rev.id, event: 'manual', cursor: {}, status: 'running' },
      })
      const unit = await tx.workUnit.create({
        data: { workflowRunId: wfRun.id, repository: 'github.com/4201', workspace: 'proj-a',
          branch: unitCase.writer.branch, generation: unitCase.writer.generation },
      })
      await tx.devTicketWriter.update({ where: { id: unitCase.writer.id }, data: { workUnitId: unit.id } })
      const unitWriter = (await readWriter(tx, unitCase.writer.id))!
      assert.equal(unitWriter.workUnitId, unit.id)
      const stockRoutes: WorkspaceReader = async scope => (await routes(scope)).map(r => ({
        ...r, publisherTokenFile: '/dev/null', ticketOrigin: 'https://nessie.test',
      }))
      assert.ok(await reconcilePublication(tx, unitWriter, stockRoutes, unitPr.host))
      assert.equal((await readWriter(tx, unitCase.writer.id))!.prNumber, 43)
      assert.equal((await tx.workUnit.findUniqueOrThrow({ where: { id: unit.id } })).pullRequestUrl, unitPr.url)
      throw rollback
    }), error => error === rollback)
  } finally {
    for (const { id, host } of createdLinks) {
      const w = await readWriter(db, id)
      if (w?.sessionId) {
        const t = host.threads.get(w.sessionId)
        if (t) Object.assign(t, { archived: true, status: 'completed', activeRunId: null })
      }
      await db.devTicketWriter.update({ where: { id }, data: { withdrawnAt: new Date(), releasedAt: new Date() } })
      await db.devThreadLink.update({ where: { id }, data: { state: 'closed', fencedAt: new Date() } })
    }
    for (const { id, ...data } of savedHosts) await db.executor.update({ where: { id }, data })
  }
}
