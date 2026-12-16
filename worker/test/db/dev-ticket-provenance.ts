import assert from 'node:assert/strict'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { authorizeContextSources } from '../../src/run/execute/context-source-authority.js'
import { sourceReceiptFromSink } from '../../src/run/execute/context-source-receipt.js'
import { ticketWorkHostOutputRefusal, TICKET_WORK_HOST_OUTPUT_REFUSAL } from '../../src/run/execute/ticket-work-setup.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { authorizeDevThread } from '../../src/run/dev-thread-authority.js'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { launchConversationScope } from '../../src/run/executor-host-output.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

export async function checkTicketReceipt(ctx: BuiltinToolRuntimeContext, environmentId: string, taskId: string,
  installerId: string) {
  const consumedSources = createConsumedSourceSink()
  const auth = await authorizeDevThread({ ...ctx, consumedSources }, environmentId, taskId)
  const receipt = () => sourceReceiptFromSink('run-source:' + ctx.run.id, consumedSources)
  const renew = () => authorizeContextSources({ prisma: ctx.prisma } as ExecutionDependencies,
    { actorContext: ctx.actorContext } as RunExecuteJobPayload,
    { run: ctx.run, agent: { id: ctx.agentId }, channel: { ...ctx.channel, teamId: auth.teamId },
      consumedSources } as RunContext, [receipt()])
  await renew()
  assert.deepEqual(receipt().basis, [{ scopeType: 'project', scopeId: auth.projectId }])
  consumedSources.add({ scopeType: 'user', scopeId: installerId })
  await assert.rejects(renew(), /revoked or cannot be traced/)
}

export async function checkCapacityWrites(ctx: BuiltinToolRuntimeContext,
  connect: Parameters<typeof runDevMachines>[1]) {
  const consumedSources = createConsumedSourceSink()
  const ticket = { ...ctx, consumedSources, resolvedBuiltinToolIds: new Set(['dev_thread_start']) }
  const answer = await runDevMachines(ticket, connect)
  assert.ok(JSON.parse(answer.outputPreview).unassignedEnvironments.length)
  const tools = ['dev_thread_start', 'ticket_update']
  for (const name of tools) assert.equal(ticketWorkHostOutputRefusal(name, ticket), null)
  consumedSources.addHostOutputScope(launchConversationScope(ctx.channel.id))
  for (const name of tools) assert.equal(ticketWorkHostOutputRefusal(name, ticket), TICKET_WORK_HOST_OUTPUT_REFUSAL)
}
