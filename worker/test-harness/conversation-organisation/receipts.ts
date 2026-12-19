/** Invented rows for one evaluation turn. No writes, messages or external services. */
import { AgentConversationStartInputSchema } from '../../src/run/pa-tools/agent-conversation-start.js'
import { MOVE_REFUSALS, moveRequestOf, parseConversationMove } from '../../src/run/pa-tools/agent-conversation-move.js'
import { cancellationTarget, requireString, scheduledTaskId } from '../../src/run/schedule-input.js'
import { describeScheduleDestination, missingScheduleChannel } from '../../src/run/schedule-target.js'
import { scheduledTaskList } from '../../src/run/schedule-tools.js'
import { id } from '../agent-communication/scenarios/shared.js'
import { DIGEST, OTHER_CHAT, SCHEDULE, THIS_CHAT, type OrganisationCase } from './cases.js'
import { readSchedule, type Call } from './grade.js'

const tasks = [
  { id: SCHEDULE, name: 'Weekly unpaid invoices check', timing: 'cron "0 9 * * 1" (UTC)',
    instructions: 'Check which client invoices are still unpaid and tell me.' },
  { id: DIGEST, name: 'Daily standup digest', timing: 'cron "0 8 * * 1-5" (UTC)',
    instructions: 'Summarise the daily standup.' },
]
type Task = typeof tasks[number] & { thread: string; active: boolean; oneOff: boolean }
const OFFSITE = id('organisation:thread:offsite')
const fail = (reason: string): never => { throw new Error(reason) }

/** Each catalogue gets its own rows. Later reads see only the mutations that succeeded. */
export const createReceipts = (entry: OrganisationCase) => {
  const { agent, sources, now, name } = entry.scenario
  const visible: Task[] = tasks.filter(task => sources.includes(task.id))
    .map(task => ({ ...task, thread: THIS_CHAT, active: true, oneOff: false }))
  const chats = new Map([[THIS_CHAT, 'Planning'], [OTHER_CHAT, 'Finance'], [OFFSITE, 'Offsite']])
  const open = (title = 'New conversation') => {
    const key = id(`${name}:conversation:${chats.size}`)
    chats.set(key, title)
    return key
  }
  const moved = new Map<string, string>()

  const move = (args: Call['arguments']) => {
    const parsed = parseConversationMove(args)
    const { from, to, requestKey } = moveRequestOf(id(name), THIS_CHAT, parsed)
    const replay = moved.get(requestKey)
    if (replay) return replay
    const named = from.sourceIds
    const selected = visible.filter(task => task.active && !task.oneOff
      && (named ? named.includes(task.id) : task.thread === from.threadId))
    if (named && selected.length !== named.length) return fail(MOVE_REFUSALS.not_found)
    if (!selected.length) return fail(MOVE_REFUSALS.nothing_to_move)
    if (entry.refusal) return fail(entry.refusal)
    const blocked = selected.some(task => task.id === entry.kept)
    if (blocked && (named || selected.length === 1)) return fail(MOVE_REFUSALS.skip_when_empty)
    if (to !== 'new' && !chats.has(to.threadId)) return fail(MOVE_REFUSALS.destination_not_found)
    const thread = to === 'new' ? open(parsed.title) : to.threadId
    if (selected.every(task => task.id === entry.kept || task.thread === thread)) {
      return fail(MOVE_REFUSALS.same_conversation)
    }
    const lines = selected.map(task => {
      if (task.id === entry.kept) {
        return `- stayed: "${task.name}", because it posts only when its own conversation has something new`
      }
      if (task.thread === thread) return `- already there: "${task.name}"`
      task.thread = thread
      return `- "${task.name}" (id ${task.id})`
    })
    const output = [
      `Moved to ${to === 'new' ? 'a new conversation' : 'that conversation'} (threadId=${thread}):`,
      ...lines,
      'Work already started finishes in the conversation it started in. A live card for the destination is posted here.',
    ].join('\n')
    moved.set(requestKey, output)
    return output
  }

  const schedule = (args: Call['arguments']) => {
    const instructions = requireString(args['instructions'], 'instructions')
    if (args['id'] !== undefined) {
      const key = scheduledTaskId(args['id'])
      const row = visible.find(task => task.active && task.id === key)
      if (!row) return fail('No active scheduled task found matching that id.')
      const replacement = args['schedule'] === undefined ? null
        : readSchedule({ ...args, id: undefined }, new Date(now))
      if (args['schedule'] !== undefined && !replacement) return fail('Invalid schedule.')
      const repeating = replacement && row.oneOff && replacement.parsed.config['mode'] !== 'once'
      if (args['target'] !== undefined || (args['conversation'] !== undefined && !repeating)) {
        return fail('An amendment keeps its destination.')
      }
      const title = args['name'] === undefined ? row.name : requireString(args['name'], 'name')
      if (replacement) {
        row.timing = replacement.parsed.describe
        row.oneOff = replacement.parsed.config['mode'] === 'once'
        if (repeating && replacement.conversation === 'own') row.thread = open(title)
      }
      Object.assign(row, { instructions, name: title })
      return `Updated scheduled task ${key} (thread ${row.thread}).`
    }
    const target = typeof args['target'] === 'string' ? args['target'].trim() : ''
    if (target) return fail(missingScheduleChannel(target))
    const result = readSchedule(args, new Date(now))
    if (!result) return fail('The requested schedule or destination is invalid.')
    const oneOff = result.parsed.config['mode'] === 'once'
    const created = !oneOff && result.conversation === 'own'
    const title = typeof args['name'] === 'string' ? args['name'].trim() : ''
    const thread = created ? open(title || 'Scheduled updates') : THIS_CHAT
    const key = id(`${name}:schedule:${visible.length}`)
    visible.push({ id: key, instructions, timing: result.parsed.describe, name: title, thread, active: true, oneOff })
    const destination = describeScheduleDestination({ label: 'this chat', threadId: THIS_CHAT },
      { created, threadId: thread }, { conversation: result.conversation, oneOff })
    return `Scheduled task created (id ${key}). Runs ${result.parsed.describe}, `
      + `reporting into ${destination}. Next run: ${result.fires.toISOString()}.`
  }

  return ({ name: tool, arguments: args }: Call) => {
    switch (tool) {
      case 'agent_conversation_move': return move(args)
      case 'agent_conversations_list': return [
        `Conversations with ${agent.name} (${chats.size})`,
        ...Array.from(chats, ([key, title]) =>
          `- ${title} · your DM with ${agent.name} · ${key === OFFSITE ? 'idle' : 'active'} · threadId=${key}`),
        'nextCursor=none',
      ].join('\n')
      case 'agent_conversation_start': {
        const input = AgentConversationStartInputSchema.parse(args)
        const addressed = input.agent === id(`${name}:agent`) || input.agent.toLowerCase() === agent.name.toLowerCase()
        if (!addressed || input.channel) return fail('No matching agent or room.')
        return `Conversation started with ${agent.name} (threadId=${open(input.title)}).`
      }
      case 'list_scheduled_tasks': {
        const key = args['id'] === undefined ? undefined : scheduledTaskId(args['id'])
        const matches = visible.filter(task => key === undefined || task.id === key)
        const lines = matches.map(task => `- [${task.id}] ${task.name}: ${task.instructions} — `
          + `${task.timing} → a DM (thread ${task.thread}; ${task.active ? 'active' : 'cancelled'})`)
        return scheduledTaskList(lines, entry.scenario.access.includes('calendar_event_update'))
      }
      case 'schedule_task': return schedule(args)
      case 'cancel_scheduled_task': {
        const target = cancellationTarget(args)
        const task = visible.find(item => target.id !== undefined ? item.id === target.id
          : item.name.toLowerCase() === target.name.toLowerCase())
        if (!task) return fail('No scheduled task found.')
        task.active = false
        return `Cancelled scheduled task "${task.name}".`
      }
      default: return fail('This evaluation cannot perform that operation.')
    }
  }
}
