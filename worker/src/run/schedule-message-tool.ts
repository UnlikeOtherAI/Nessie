import { CHAT_MESSAGE_MAX_CHARS, redactDetectedSecrets } from '@nessie/schemas'
import { resolveEffectiveUserId, runScheduleTaskTool } from './schedule-tools.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

/** Exact delivery uses the same owner, destination and leased scheduler as scheduled work. */
export const runScheduleMessageTool = async (
  context: BuiltinToolRuntimeContext,
  input: { content?: unknown; schedule?: unknown; target?: unknown; name?: unknown; conversation?: unknown },
): Promise<ToolExecutionResult> => {
  if (!resolveEffectiveUserId(context)) throw new Error('A saved message requires a trusted human authorizer.')
  if (typeof input.content !== 'string' || !input.content.trim()) throw new Error('content is required.')
  const content = redactDetectedSecrets(input.content)
  if (content.length > CHAT_MESSAGE_MAX_CHARS) throw new Error(`Message exceeds ${CHAT_MESSAGE_MAX_CHARS} characters.`)
  const schedule = input.schedule as Record<string, unknown> | undefined
  if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) throw new Error('schedule is required.')
  if (schedule['kind'] === 'recurring') {
    if (typeof schedule['timezone'] !== 'string' || !schedule['timezone'].trim()) {
      throw new Error('A recurring message requires the recipient IANA timezone; ask if it is unknown.')
    }
    try { new Intl.DateTimeFormat('en', { timeZone: schedule['timezone'] }).format() } catch {
      throw new Error('schedule.timezone must be a valid IANA timezone.')
    }
  }
  if (schedule['kind'] === 'once'
    && (typeof schedule['at'] !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/i.test(schedule['at']))) {
    throw new Error('schedule.at must include its UTC offset or Z; resolve the recipient local time first.')
  }
  const result = await runScheduleTaskTool(context, {
    instructions: content, schedule: input.schedule, target: input.target, name: input.name,
    conversation: input.conversation,
  }, { content })
  return { ...result, outputPreview: result.outputPreview
    + (content !== input.content ? '\nDetected secrets were redacted in the saved message.' : '') }
}
