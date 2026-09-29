// The worker's half of the real-stack check, run in this process against the
// real database: the run's MCP toolset exactly as `buildMcpToolset` builds it,
// and a DeepCRM approval parked the way the run's own dispatch and suspension
// park one.
//
// The seam is `DeepCrmRunOptions.callTool` (worker/src/run/deepcrm-toolset.ts),
// the one network call of an agent's DeepCRM tool, together with the signer
// `DeepCrmRunOptions.connection.identity`. Not `dispatchMcpTool`: the generic
// dispatch builds a transport without `statelessMcp` and cannot carry an MRTR
// continuation, and the DeepCRM branch never reaches it. The embedded worker
// cannot take either seam — it builds its connection from the environment in
// `startWorker()` and `run-setup-mcp.ts` passes no caller through — so this
// check drives the worker's own functions here instead (see the wave report).
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { MCP_URL, UOA } from './seed.mjs'

const fromRepo = (path) => import(pathToFileURL(resolve(REPO_ROOT, path)).href)
const { buildMcpToolset } = await fromRepo('worker/dist/run/mcp-toolset.js')
const { createConsumedSourceSink } = await fromRepo('worker/dist/run/execute/disclosure-basis.js')
const { loadRunContext } = await fromRepo('worker/dist/run/execute/lifecycle.js')
const { suspendRunForApproval } = await fromRepo('worker/dist/run/execute/approval-suspend.js')

/** A person's UOA sign-in for the team, as their session carries it into a run. */
export const signedIn = (userId) => ({
  subject: `uoa-${userId}`, tokenVersion: 1, organizationId: UOA.organizationId, teamId: UOA.teamId,
})

/** The actor context of a person's own message in a room, as the API hands it to the worker. */
export const personRun = ({ organizationId, projectId, teamId, channelId }, userId) => ({
  actor: { actorType: 'user', actorId: userId, roles: [] },
  tenant: { organizationId, projectId, teamId },
  actionContext: { requestId: `req-deepcrm-real-${userId}`, channelId, uoaIdentity: signedIn(userId) },
})

/** Nessie's DeepCRM signer, recording who each call was signed as. */
const recordingSigner = () => {
  const calls = []
  return {
    calls,
    identity: {
      appCredentialHeaders: () => ({ authorization: 'Bearer dck_deepcrm_real_stack_check_0000' }),
      humanToolCallHeaders: async () => ({}),
      agentToolCallHeaders: async (call) => {
        calls.push(call)
        return { 'x-nessie-context': `signed-as-${call.identity.subject}` }
      },
      listCallHeaders: async () => ({}),
    },
  }
}

/** DeepCRM asking for a team admin's approval, as its `withApproval` tools answer. */
export const approvalAsked = (message) => ({
  isError: false, content: [], resultType: 'input_required', requestState: 'sealed-by-deepcrm-e2e',
  inputRequests: {
    approval: {
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message,
        requestedSchema: { type: 'object', properties: { approved: { type: 'boolean' }, note: { type: 'string' } } },
      },
    },
  },
})

/**
 * The run's toolset, with DeepCRM answering from `answers` in turn. `run` is
 * the run facts the approval path needs; a read-only build passes none.
 */
export const workerToolset = async (prisma, input) => {
  const signer = recordingSigner()
  const sent = []
  const answers = [...(input.answers ?? [])]
  const toolset = await buildMcpToolset(prisma, input.organizationId, input.toolPolicy ?? null, input.actorContext, {
    agentId: input.agentId, agentKind: 'shared', channelId: input.channelId,
  }, { organizationId: input.organizationId, actorId: input.agentId }, {
    consumedSources: createConsumedSourceSink(),
    deepCrm: {
      connection: { identity: signer.identity, mcpUrl: MCP_URL },
      run: input.run ?? {
        runId: '00000000-0000-4000-8000-000000000000', taskId: '00000000-0000-4000-8000-000000000000',
        threadId: '00000000-0000-4000-8000-000000000000', messageId: 'message-1', interactive: true,
        agentName: 'Sales Assistant', channel: { id: input.channelId, projectId: null, systemChannelType: null },
      },
      callTool: async (call) => {
        sent.push(call)
        const next = answers.shift()
        if (!next) throw new Error('DeepCRM was asked more often than the check expected')
        return next
      },
    },
  })
  return { sent, signer, toolset }
}

/**
 * A person asks the agent to delete a record; DeepCRM answers `input_required`.
 * The run's dispatch writes the `deepcrm.tool.continue` request, and the run's
 * own suspension posts the card and parks it — the path the agentic loop takes.
 * No model turn ran, so there is no checkpoint to name on the card.
 */
export const parkOnApproval = async (prisma, realtimeTransport, input) => {
  const run = await prisma.run.create({
    data: { agentId: input.agentId, status: 'running', threadId: input.threadId },
  })
  const task = await prisma.task.create({ data: { agentId: input.agentId, organizationId: input.organizationId,
    runId: run.id } })
  const toolCallId = 'call-deepcrm-delete-1'
  // The run's main loop claims each external call before dispatching it (`tool-effect-ledger.ts`).
  await prisma.runToolEffect.create({
    data: { runId: run.id, toolCallId, toolName: 'mcp_crm_record_delete', state: 'dispatched' },
  })
  const built = await workerToolset(prisma, {
    ...input,
    answers: [approvalAsked(input.message)],
    run: {
      runId: run.id, taskId: task.id, threadId: input.threadId, messageId: 'message-1', interactive: true,
      agentName: 'Sales Assistant', channel: { id: input.channelId, projectId: input.projectId, systemChannelType: null },
    },
  })
  const result = await built.toolset.dispatch('mcp_crm_record_delete', input.args, toolCallId)
  if (!result.pendingApproval) throw new Error(`the dispatch did not park: ${result.output}`)
  const payload = {
    actorContext: input.actorContext, agentId: input.agentId, interactive: true, messageId: 'message-1',
    runId: run.id, taskId: task.id,
  }
  const context = await loadRunContext(prisma, payload)
  if (!context) throw new Error('the run could not be loaded as the worker loads it')
  // What the loop hands the suspension: the request, its notice and its tool, as the dispatch returned them.
  await suspendRunForApproval({ prisma, realtimeTransport }, payload, context, {
    approvalId: result.pendingApproval.approvalId,
    invocations: [],
    notice: result.pendingApproval.notice,
    responseText: '',
    toolName: result.pendingApproval.toolName,
  })
  return { ...built, approvalId: result.pendingApproval.approvalId, result, runId: run.id, toolCallId }
}
