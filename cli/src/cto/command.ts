import { parseArgs } from 'node:util'
import { Api, check, context, Refusal, uuid } from './api.js'
import { computers, questions, reconnect, sessions } from './computers.js'
import { backlog, boards, message, rooms, ticket, writers } from './project.js'
import { receipt, resume, start } from './work.js'
import { doctor } from './doctor.js'

const usage = {
  context: '',
  inspect: '',
  backlog: '[--board ID]',
  ticket: '--ticket ID',
  writers: '',
  message: '--channel ID --agent ID --request UUID (--dry-run | --yes) < message.txt',
  start: '--ticket ID --trigger ID (--dry-run | --confirm REVIEW)',
  receipt: '--ticket ID --event ID',
  resume: '--ticket ID --work ID (--dry-run | --revision N --yes)',
  computers: '',
  doctor: '--computer ID --agent ID [--local]',
  sessions: '[--computer ID]',
  questions: '--computer ID --thread ID',
  reconnect: '--computer ID [--enable-linger] (--dry-run | --yes)',
}
type Command = keyof typeof usage
const teamOnly = ['computers', 'doctor', 'sessions', 'questions', 'reconnect']
const help = [
  'nessie cto COMMAND [--json]',
  'Use NESSIE_CTO_SESSION from a person sign-in and NESSIE_CTO_API for a self-hosted origin.',
  'context shows the selected team. Other commands require --team ID.',
  'Project commands also require --project ID. All Nessie IDs are UUIDs.',
  ...Object.entries(usage).map(([name, flags]) =>
    '  ' + name + ' ' + flags + (teamOnly.includes(name) ? '  (team)' : '')),
  'Review the exact ticket and rule before confirming. Retry with the same review or message request ID.',
  'Resume applies to a resumable ticket Goal. Pending questions and holds require their own review.',
  'doctor compares Computer access with visible ticket grants. Add --local only on the paired host.',
  'Reconnect runs on the paired host as its owner. --enable-linger enables Linux user services after logout.',
  'Exit 2 means unverified pickup or blocked recovery. Exit 1 means refusal or request failure.',
].join('\n')

function parse(args: string[]) {
  const { values, positionals, tokens } = parseArgs({ args, allowPositionals: true, tokens: true, options: {
    json: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, yes: { type: 'boolean' }, local: { type: 'boolean' },
    'enable-linger': { type: 'boolean' }, team: { type: 'string' }, project: { type: 'string' },
    board: { type: 'string' }, ticket: { type: 'string' }, trigger: { type: 'string' },
    channel: { type: 'string' }, agent: { type: 'string' }, request: { type: 'string' },
    confirm: { type: 'string' }, event: { type: 'string' }, work: { type: 'string' },
    revision: { type: 'string' }, computer: { type: 'string' }, thread: { type: 'string' },
  } })
  const command = positionals[0] as Command
  check(positionals.length === 1 && Object.hasOwn(usage, command), 'Choose a command from nessie cto --help.')
  const allowed = new Set(['json', ...(command === 'context' ? [] : ['team']),
    ...(teamOnly.includes(command) || command === 'context' ? [] : ['project']),
    ...Array.from(usage[command].matchAll(/--([a-z-]+)/g), m => m[1])])
  for (const token of tokens) {
    if (token.kind !== 'option') continue
    check(allowed.delete(token.name) && token.value !== '', 'Unexpected or repeated option. See nessie cto --help.')
  }
  if (command !== 'context') uuid(values.team)
  if (allowed.has('project')) throw new Refusal('Specify --project ID.')
  if (values.project) uuid(values.project)
  if (usage[command].includes('--dry-run')) {
    check(Boolean(values['dry-run']) !== Boolean(values.yes || values.confirm),
      'Select exactly one of dry run or explicit confirmation.')
  }
  return { command, values }
}

async function execute(api: Api, { command, values: v }: ReturnType<typeof parse>) {
  const { scope, projects } = await context(api, v.team, v.project)
  switch (command) {
    case 'context': return { team: scope.team, organization: scope.organization, user: scope.user, projects }
    case 'inspect': return { project: projects.find(p => p.id === scope.project),
      rooms: await rooms(scope), boards: await boards(scope) }
    case 'backlog': return backlog(scope, v.board && uuid(v.board))
    case 'ticket': return ticket(scope, uuid(v.ticket))
    case 'writers': return writers(scope)
    case 'message': return message(scope, uuid(v.channel), uuid(v.agent), uuid(v.request), !!v.yes)
    case 'start': return start(scope, uuid(v.ticket), uuid(v.trigger), v.confirm)
    case 'receipt': return receipt(scope, uuid(v.ticket), uuid(v.event))
    case 'resume':
      check(v.yes ? /^[1-9]\d*$/.test(v.revision ?? '') : !v.revision, 'Confirm the reviewed Goal with --revision N --yes.')
      return resume(scope, uuid(v.ticket), uuid(v.work), v.yes ? Number(v.revision) : undefined)
    case 'computers': return computers(scope)
    case 'doctor': return doctor(scope, uuid(v.computer), uuid(v.agent), !!v.local)
    case 'sessions': return sessions(scope, v.computer && uuid(v.computer))
    case 'questions': return questions(scope, uuid(v.computer), v.thread ?? '')
    case 'reconnect': return reconnect(scope, uuid(v.computer), !!v.yes, !!v['enable-linger'])
  }
}

export async function runCto(args: string[]) {
  const json = args.includes('--json')
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    console.log(json ? JSON.stringify({ help }) : help)
    return
  }
  try {
    const options = parse(args)
    const api = new Api()
    const result = await execute(api, options)
    if (('verified' in result && !result.verified) || ('blocked' in result && result.blocked)) process.exitCode = 2
    const { command, values } = options
    console.log(api.redact(JSON.stringify({ command, team: values.team, project: values.project,
      dryRun: !!values['dry-run'], result }, null, json ? undefined : 2)))
  } catch (error) {
    const reason = error instanceof Refusal ? error.message : error instanceof TypeError && 'code' in error
      && String(error.code).startsWith('ERR_PARSE_ARGS') ? 'Invalid options. See nessie cto --help.'
      : 'Request failed. Check the origin and connection. Reconcile any prior receipt before retrying.'
    if (json) console.log(JSON.stringify({ error: reason }))
    else console.error(reason)
    process.exitCode = 1
  }
}
