import { setTimeout as delay } from 'node:timers/promises'

import { decryptExecutorCommandJson, executorRunChainRoot } from '@nessie/executor-manage'
import type { ToolSchemaDescriptor } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { executorDispatchResult } from './executor-command-dispatch.js'
import { presentExecutorResultForModel } from './executor-result-presentation.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'

/**
 * Computer work the agent does not wait on (contract §11.2, §11.4).
 *
 * A computer tool waits a few seconds for its answer; work still running then
 * — a long program, a launch waiting for the computer's owner to allow it, a
 * command waiting for a free slot — comes back as a handle, so the agent can
 * start other work and decide what to wait for. `computer_wait` waits on one
 * or more handles for all or any of them, up to its timeout, and answers each
 * one's result or what it is still doing.
 */

export const COMPUTER_WAIT_TOOL_NAME = 'computer_wait'
/** How long a computer tool waits for its answer before handing back a handle. */
export const EXECUTOR_COMMAND_ANSWER_WITHIN_MS = 10_000
const WAIT_DEFAULT_SECONDS = 120
const WAIT_MAX_SECONDS = 600
const WAIT_POLL_MS = 1_000
const HANDLES_MAX = 16
/** The batch's backstop for a wait: its longest timeout and a margin. */
export const COMPUTER_WAIT_TOOL_TIMEOUT_MS = (WAIT_MAX_SECONDS + 30) * 1_000

export const computerWaitDescriptor: ToolSchemaDescriptor = {
  toolName: COMPUTER_WAIT_TOOL_NAME,
  description: 'Wait for computer work you started that answered with a handle. until=all waits for every handle, '
    + 'until=any returns when the first one finishes. It returns each handle\'s result, or what it is still doing: '
    + 'running, waiting to start, or waiting for the computer\'s owner to allow it. While the owner has not '
    + 'answered, tell the person what you are waiting for. Calling it again with the unfinished handles is expected.',
  inputSchema: {
    additionalProperties: false,
    properties: {
      handles: { items: { format: 'uuid', type: 'string' }, maxItems: HANDLES_MAX, minItems: 1, type: 'array' },
      timeoutSeconds: { maximum: WAIT_MAX_SECONDS, minimum: 0, type: 'integer' },
      until: { enum: ['all', 'any'], type: 'string' },
    },
    required: ['handles'],
    type: 'object',
  },
}

const WaitArgs = z.object({
  handles: z.array(z.string().uuid()).min(1).max(HANDLES_MAX),
  timeoutSeconds: z.number().int().min(0).max(WAIT_MAX_SECONDS).optional(),
  until: z.enum(['all', 'any']).optional(),
}).strict()

export type ExecutorCommandProgress = 'done' | 'running' | 'waiting_to_start' | 'waiting_for_owner' | 'unknown'

type CommandRow = {
  id: string
  state: string
  daemonWaitingFor: string | null
  deliveryPayloadCiphertext: string | null
  resultCiphertext: string | null
  binding: { operationKey: string }
  runSession: { runId: string } | null
}

export const executorCommandProgress = (row: Pick<CommandRow, 'daemonWaitingFor' | 'state'>): ExecutorCommandProgress => {
  if (row.state === 'result_acknowledged') return 'done'
  if (row.state === 'unknown_outcome') return 'unknown'
  if (row.daemonWaitingFor === 'owner') return 'waiting_for_owner'
  if (row.daemonWaitingFor === 'start' || row.state === 'leased' || row.state === 'accepted') return 'waiting_to_start'
  return 'running'
}

/** The program a launch names — `docker build` — from its arguments, for the owner's wait. */
export const executorCommandProgram = (args: Record<string, unknown>): string | null => {
  const program = typeof args.program === 'string' ? args.program : null
  if (program) {
    const rest = Array.isArray(args.args) ? args.args.filter((value): value is string => typeof value === 'string') : []
    return [program, ...rest].join(' ').trim().slice(0, 120) || null
  }
  const inner = args.arguments
  if (inner && typeof inner === 'object' && typeof (inner as { command?: unknown }).command === 'string') {
    return ((inner as { command: string }).command).trim().slice(0, 120) || null
  }
  return null
}

const STILL: Record<Exclude<ExecutorCommandProgress, 'done'>, (program: string | null) => string> = {
  running: (program) => `${program ? `\`${program}\`` : 'It'} is still running on the computer.`,
  waiting_to_start: () => 'It is waiting for its turn on the computer.',
  waiting_for_owner: (program) => `It is waiting for the computer's owner to allow ${program ? `\`${program}\`` : 'it'}.`
    + ' Tell the person what you are waiting for.',
  unknown: () => 'Nessie could not confirm whether it finished. Check its effect before running it again.',
}

/** The conversation's line for the work being waited on. */
export const executorWaitLine = (
  states: ReadonlyArray<{ progress: ExecutorCommandProgress; program: string | null }>,
): string => {
  const owner = states.find((entry) => entry.progress === 'waiting_for_owner')
  if (owner) return `Waiting for the computer's owner to allow ${owner.program ? `\`${owner.program}\`` : 'a program'}.`
  return 'Waiting for the computer.'
}

/** A computer tool's answer when its work outlasted the answer window. */
export const executorCommandHandleResult = async (
  prisma: Pick<PrismaClient, 'executorCommand'>,
  outcome: { commandId: string; toolCallRecordId: string },
  args: Record<string, unknown>,
): Promise<AgenticToolResult> => {
  const row = await prisma.executorCommand.findUnique({
    where: { id: outcome.commandId }, select: { daemonWaitingFor: true, state: true },
  })
  const progress = row ? executorCommandProgress(row) : 'running'
  const program = executorCommandProgram(args)
  const status = progress === 'done' ? 'running' : progress
  return {
    inputSummary: summarizeToolInput(args),
    output: JSON.stringify({
      handle: outcome.commandId,
      status,
      ...(program ? { program } : {}),
      next: `${STILL[status](program)} Call ${COMPUTER_WAIT_TOOL_NAME} with this handle for its result; `
        + 'you can do other work first.',
    }),
    success: true,
    toolCallRecordId: outcome.toolCallRecordId,
  }
}

const readHandles = (prisma: PrismaClient, ids: readonly string[]) => prisma.executorCommand.findMany({
  where: { id: { in: [...ids] } },
  select: {
    id: true, state: true, daemonWaitingFor: true, deliveryPayloadCiphertext: true, resultCiphertext: true,
    binding: { select: { operationKey: true } }, runSession: { select: { runId: true } },
  },
})

export const executeComputerWait = async (
  input: {
    prisma: PrismaClient
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    runId: string
    onProgress?: (toolName: string, line: string) => Promise<void>
  },
  modelArgs: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<AgenticToolResult> => {
  const inputSummary = summarizeToolInput(modelArgs)
  const parsed = WaitArgs.safeParse(modelArgs)
  if (!parsed.success) {
    return { correctable: true, inputSummary, output: 'Pass handles: the handle each computer tool answered with.', success: false }
  }
  const handles = [...new Set(parsed.data.handles)]
  const until = parsed.data.until ?? 'all'
  const deadline = Date.now() + (parsed.data.timeoutSeconds ?? WAIT_DEFAULT_SECONDS) * 1_000
  // A handle is this run's: its session belongs to the run's continuation chain.
  const chain = await executorRunChainRoot(input.prisma, input.runId)
  const programs = new Map<string, string | null>()
  let lastLine = ''
  for (;;) {
    signal?.throwIfAborted()
    const rows = (await readHandles(input.prisma, handles)).filter((row) => row.runSession?.runId === chain)
    const known = new Set(rows.map((row) => row.id))
    const unknown = handles.filter((id) => !known.has(id))
    if (unknown.length) {
      return { correctable: true, inputSummary, output: `Not a handle from this conversation's computer work: ${unknown.join(', ')}.`, success: false }
    }
    const states = rows.map((row) => {
      if (!programs.has(row.id)) {
        const payload = row.deliveryPayloadCiphertext
          ? decryptExecutorCommandJson(input.encryptionSecret, row.deliveryPayloadCiphertext) : {}
        const args = payload.args && typeof payload.args === 'object' ? payload.args as Record<string, unknown> : {}
        programs.set(row.id, executorCommandProgram(args))
      }
      return { row, progress: executorCommandProgress(row), program: programs.get(row.id) ?? null }
    })
    const finished = states.filter((entry) => entry.progress === 'done' || entry.progress === 'unknown')
    const satisfied = until === 'any' ? finished.length > 0 : finished.length === states.length
    if (satisfied || Date.now() >= deadline) return present(states, input.encryptionSecret, inputSummary)
    const line = executorWaitLine(states.filter((entry) => entry.progress !== 'done'))
    if (line !== lastLine) {
      lastLine = line
      await input.onProgress?.(COMPUTER_WAIT_TOOL_NAME, line)
    }
    await delay(Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now())), undefined, { signal })
  }
}

const present = (
  states: ReadonlyArray<{ row: CommandRow; progress: ExecutorCommandProgress; program: string | null }>,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  inputSummary: string,
): AgenticToolResult => {
  const sections = states.map(({ row, progress, program }) => {
    if (progress === 'done' && row.resultCiphertext) {
      const document = decryptExecutorCommandJson(encryptionSecret, row.resultCiphertext)
      const shaped = presentExecutorResultForModel(row.binding.operationKey, program ? { program } : {},
        { inputSummary, ...executorDispatchResult(document) })
      return `Handle ${row.id}: finished.\n${shaped.output}`
    }
    const status = progress === 'done' ? 'running' : progress
    return `Handle ${row.id}: ${status}. ${STILL[status](program)}`
  })
  return { inputSummary, output: sections.join('\n\n'), success: true }
}
