/**
 * Where a tap on a Home Screen widget may lead: the pages worth reaching from there, and the screens that start
 * something. The designer is told this list, and a fixed link has to be on it, so a tap never opens a page that does
 * not exist. `mobile/src/core/home-widget-places.test.ts` holds every entry to the screens the apps have.
 *
 * It only grows. A design keeps its links for years, and nothing here grants access: the page checks that itself.
 */
export type HomeWidgetPlace = { path: string; opens: string; query?: Readonly<Record<string, string>> }

const PLACES: readonly HomeWidgetPlace[] = [
  { path: '/channels', opens: 'the list of channels and conversations' },
  { path: '/channels/:channelId', opens: 'one channel, or the conversation with one person or agent' },
  { path: '/channels/:channelId/threads/:threadId', opens: 'one conversation in it',
    query: { message: 'the message to show' } },
  { path: '/channels/inbox/unread', opens: 'everything unread' },
  { path: '/channels/inbox/threads', opens: 'reply threads' },
  { path: '/channels/inbox/all', opens: 'all connected mail' },
  { path: '/channels/inbox/mail/:source/:accountId', opens: 'one mailbox; source is gmail, microsoft or mailbox' },
  { path: '/channels/inbox/mail/:source/:accountId/threads/:threadId', opens: 'one email conversation' },
  { path: '/alerts', opens: 'alerts and what waits for approval' },
  { path: '/calendar', opens: 'the calendar' },
  { path: '/calendar/events/:eventId', opens: 'one event' },
  { path: '/projects', opens: 'the projects' },
  { path: '/projects/:projectId', opens: 'one project' },
  { path: '/projects/:projectId/board', opens: 'its board',
    query: { board: 'which board', task: 'the ticket to open over it' } },
  { path: '/projects/:projectId/backlog', opens: 'its backlog' },
  { path: '/projects/:projectId/insights', opens: 'its insights' },
  { path: '/projects/:projectId/docs', opens: 'its documents' },
  { path: '/projects/:projectId/dashboards', opens: 'its dashboards' },
  { path: '/projects/:projectId/dashboards/:dashboardId', opens: 'one dashboard' },
  { path: '/knowledge-base', opens: 'documents' },
  { path: '/knowledge-base/latest', opens: 'the latest documents' },
  { path: '/knowledge-base/spaces/:spaceId', opens: 'one space of documents' },
  { path: '/knowledge-base/pages/:pageId', opens: 'one document' },
  { path: '/knowledge-base/tables', opens: 'the team’s tables' },
  { path: '/knowledge-base/tables/:tableId', opens: 'one table' },
  { path: '/knowledge-base/tables/:tableId/rows/:rowId', opens: 'one row of a table' },
  { path: '/comms/dashboard', opens: 'the overview of clients' },
  { path: '/comms/inbox', opens: 'messages from clients' },
  { path: '/comms/conversations/:conversationId', opens: 'one conversation with a client' },
  { path: '/comms/outbox', opens: 'what is about to be sent to clients' },
  { path: '/comms/outbox/:itemId', opens: 'one item of it' },
  { path: '/comms/customers', opens: 'contacts' },
  { path: '/comms/customers/:contactId', opens: 'one contact' },
  { path: '/comms/businesses', opens: 'client businesses' },
  { path: '/comms/newsletter', opens: 'newsletters' },
  { path: '/comms/outreach', opens: 'outreach' },
  { path: '/finance/live', opens: 'finance' },
  { path: '/finance/live/invoices', opens: 'invoices' },
  { path: '/dev/work', opens: 'development tickets' },
  { path: '/dev/work/:taskId', opens: 'one development ticket' },
  { path: '/dev/failing-ci', opens: 'failing checks' },
  { path: '/dev/machines', opens: 'the machines' },
  { path: '/admin/agents', opens: 'the agents' },
  { path: '/admin/agents/:agentId', opens: 'one agent’s settings' },
  { path: '/admin/automations', opens: 'automations' },
  { path: '/admin/usage', opens: 'usage' },
  { path: '/search', opens: 'search', query: { query: 'the words to search for' } },
  { path: '/settings/home-widgets', opens: 'the person’s Home Screen widgets' },
]

/** Screens that start something. The person finishes and confirms it there. */
const STARTS: readonly HomeWidgetPlace[] = [
  { path: '/channels/new', opens: 'a new message to people or agents' },
  { path: '/channels/inbox/mail/compose', opens: 'a new email' },
  { path: '/compose/ticket', opens: 'a new ticket' },
  { path: '/compose/project', opens: 'a new project' },
  { path: '/compose/channel', opens: 'a new channel', query: { projectId: 'the project it belongs to' } },
  { path: '/compose/website', opens: 'a new website' },
  { path: '/compose/clients-contacts', opens: 'adding contacts' },
  { path: '/admin/agents/new', opens: 'a new agent' },
]

export const HOME_WIDGET_PLACES = { pages: PLACES, starts: STARTS } as const

const VALUE = 'value1'
const TEMPLATE = /\{\{[^}]*\}\}/g
const stepsOf = (path: string): string[] => path.replace(/\/+$/, '').split('/')
/** Every id in Nessie has a digit. A word there is an address somebody guessed, such as /channels/unread. */
const fits = (wanted: string, step: string): boolean => {
  if (!wanted.startsWith(':')) return wanted === step
  if (wanted === ':source') return ['gmail', 'microsoft', 'mailbox', VALUE].includes(step)
  return /\d/.test(step)
}

/** Why this address opens nothing, or null. A `{{value}}` stands for one step of the path or one query value. */
export const homeWidgetPlaceProblem = (link: string): string | null => {
  const [path = '', search = ''] = link.replace(TEMPLATE, VALUE).split(/\?(.*)/s, 2)
  const steps = stepsOf(path)
  const place = [...PLACES, ...STARTS].find(({ path: wanted }) => {
    const parts = stepsOf(wanted)
    return parts.length === steps.length && parts.every((part, index) => fits(part, steps[index] ?? ''))
  })
  if (!place) {
    return `${link} is not a page of Nessie. Use a place from the list, with a real id or a value for each :id.`
  }
  const unknown = [...new URLSearchParams(search).keys()].filter(key => place.query?.[key] === undefined)
  return unknown.length ? `${place.path} does not read ${unknown.join(', ')}.` : null
}
