/** Invented rows for one evaluation turn. No writes, messages or external services. */
import { AgentConversationStartInputSchema } from '../../src/run/pa-tools/agent-conversation-start.js'
import { MOVE_REFUSALS, moveRequestOf, parseConversationMove } from '../../src/run/pa-tools/agent-conversation-move.js'
import { cancellationTarget, parseSchedule, requireString, scheduledTaskId } from '../../src/run/schedule-input.js'
import { describeScheduleDestination } from '../../src/run/schedule-target.js'
import { id } from '../agent-communication/scenarios/shared.js'
import { DIGEST, OTHER_CHAT, SCHEDULE, THIS_CHAT, type OrganisationCase } from './cases.js'
import { readSchedule, type Call } from './grade.js'

const tasks = [
  { id: SCHEDULE, name: 'Weekly unpaid invoices check', cron: '0 9 * * 1',
    instructions: 'Check which client invoices are still unpaid and tell me.' },
  { id: DIGEST, name: 'Daily standup digest', cron: '0 8 * * 1-5',
    instructions: 'Summarise the daily standup.' },
]
const NEW_CHAT = id('organisation:thread:new')
const OFFSITE = id('organisation:thread:offsite')
const fail = (output: string) => ({ output, success: false })
const ok = (output: string) => ({ output, success: true })

const move = (entry: OrganisationCase, args: Call['arguments']) => {
  const parsed = parseConversationMove(args)
  const { from, to } = moveRequestOf(id(entry.scenario.name), THIS_CHAT, parsed)
  if ('threadId' in from && from.threadId !== THIS_CHAT) return fail(MOVE_REFUSALS.nothing_to_move)
  const ids = 'sourceIds' in from ? from.sourceIds : entry.scenario.sources
  if (ids.some(source => !entry.scenario.sources.includes(source))) return fail(MOVE_REFUSALS.not_found)
  if (!ids.length) return fail(MOVE_REFUSALS.nothing_to_move)
  if (to !== 'new') {
    if (to.threadId === THIS_CHAT) return fail(MOVE_REFUSALS.same_conversation)
    if (![OTHER_CHAT, OFFSITE].includes(to.threadId)) return fail(MOVE_REFUSALS.destination_not_found)
  }
  if (entry.refusal) return fail(entry.refusal)
  if (ids.every(source => source === entry.kept)) return fail(MOVE_REFUSALS.skip_when_empty)
  const thread = to === 'new' ? NEW_CHAT : to.threadId
  return ok([
    `Moved to ${to === 'new' ? 'a new conversation' : 'that conversation'} (threadId=${thread}):`,
    ...tasks.filter(task => ids.includes(task.id)).map(task => task.id === entry.kept
      ? `- stayed: "${task.name}", because it posts only when its own conversation has something new`
      : `- "${task.name}" (id ${task.id})`),
    'Work already started finishes in the conversation it started in. A live card for the destination is posted here.',
  ].join('\n'))
}

const schedule = (entry: OrganisationCase, args: Call['arguments']) => {
  const now = new Date(entry.scenario.now)
  if (args['id'] !== undefined) {
    const key = scheduledTaskId(args['id'])
    requireString(args['instructions'], 'instructions')
    if (!entry.scenario.sources.includes(key)) return fail('No active scheduled task found matching that id.')
    if (args['target'] !== undefined || args['conversation'] !== undefined) {
      return fail('An amendment keeps its destination.')
    }
    if (args['schedule'] !== undefined) parseSchedule(args['schedule'], now)
    return ok(`Updated scheduled task ${key}. Its destination is unchanged.`)
  }
  const result = readSchedule(args, now)
  if (!result) return fail('The requested schedule or destination is invalid.')
  const oneOff = result.parsed.config['mode'] === 'once'
  const created = !oneOff && result.conversation === 'own'
  const destination = describeScheduleDestination({ label: 'this chat', threadId: THIS_CHAT },
    { created, threadId: created ? NEW_CHAT : THIS_CHAT }, { conversation: result.conversation, oneOff })
  return ok(`Scheduled task created (id ${id(entry.scenario.name)}). Runs ${result.parsed.describe}, `
    + `reporting into ${destination}. Next run: ${result.fires.toISOString()}.`)
}

/** A failed admitted call is still part of the grade, even after a later correction. */
export const receipt = (entry: OrganisationCase, { name, arguments: args }: Call) => {
  const { agent, sources } = entry.scenario
  const visible = tasks.filter(task => sources.includes(task.id))
  try {
    switch (name) {
      case 'agent_conversation_move': return move(entry, args)
      case 'agent_conversations_list': return ok([
        `Conversations with ${agent.name} (3)`,
        `- Planning · your DM with ${agent.name} · active · threadId=${THIS_CHAT}`,
        `- Finance · your DM with ${agent.name} · active · threadId=${OTHER_CHAT}`,
        `- Offsite · your DM with ${agent.name} · idle · threadId=${OFFSITE}`,
        'nextCursor=none',
      ].join('\n'))
      case 'agent_conversation_start': {
        const input = AgentConversationStartInputSchema.parse(args)
        if (input.agent !== agent.name || input.channel) return fail('No matching agent or room.')
        return ok(`Conversation started with ${agent.name} (threadId=${NEW_CHAT}).`)
      }
      case 'list_scheduled_tasks': {
        const key = args['id'] === undefined ? undefined : scheduledTaskId(args['id'])
        const matches = visible.filter(task => key === undefined || task.id === key)
        return ok(matches.map(task => `- [${task.id}] ${task.name}: ${task.instructions} — `
          + `cron "${task.cron}" (UTC) → a DM (thread ${THIS_CHAT}; active)`).join('\n')
          || 'You have no scheduled tasks.')
      }
      case 'schedule_task': return schedule(entry, args)
      case 'cancel_scheduled_task': {
        const target = cancellationTarget(args)
        const task = visible.find(item => target.id !== undefined ? item.id === target.id
          : item.name.toLowerCase() === target.name.toLowerCase())
        return task ? ok(`Cancelled scheduled task "${task.name}".`) : fail('No scheduled task found.')
      }
      default: return fail('This evaluation cannot perform that operation.')
    }
  } catch (error) {
    return fail(`Tool error: ${error instanceof Error ? error.message : String(error)}`)
  }
}
