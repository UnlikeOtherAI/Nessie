/**
 * Dashboards drawn for the visual journey (`visuals.mjs`).
 *
 * `asBuilt` is a reliability dashboard arranged the way an agent with no
 * layout guidance arranges one: two half-width number cards at the minimum
 * height, a trend at the minimum height, four full-width tables. It is the
 * regression case — a definition written before the renderer could adapt must
 * still read well. `designed` is the same data laid out by rows with the
 * presentation vocabulary an author has. `showcase` holds every widget kind
 * and every state once.
 */

const day = (index) => new Date(Date.UTC(2026, 9, 27 + index)).toISOString()
const stamp = (hour, minute) => `2026-11-10T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`

const column = (key, label, type) => ({ key, label, type, nullable: type !== 'number' })

const DAILY_CRASHES = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 12]
const DAILY_EVENTS = [612, 540, 498, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2210, 5903]

const daily = {
  columns: [
    column('day', 'Day', 'datetime'), column('crashes', 'Crashes', 'number'), column('events', 'Events', 'number'),
    column('events7d', 'Events, 7 days', 'number'), column('eventsPrior7d', 'Events, prior 7 days', 'number'),
    column('crashes7d', 'Crashes, 7 days', 'number'), column('crashesPrior7d', 'Crashes, prior 7 days', 'number'),
    column('openIssues', 'Open issues', 'number'), column('releases', 'Releases', 'number'),
  ],
  rows: DAILY_CRASHES.map((crashes, index) => ({
    day: day(index), crashes, events: DAILY_EVENTS[index],
    events7d: 8113, eventsPrior7d: 1650, crashes7d: 13, crashesPrior7d: 0, openIssues: 47, releases: 14,
  })),
}

const issue = (id, error, project, events, minute, status = 'new') => ({
  id, url: `https://unlikeotherai.sentry.io/issues/${id}/`, error, project, events, status, seen: stamp(9, minute),
})
const issues = {
  columns: [
    column('id', 'Issue', 'string'), column('url', 'Issue URL', 'string'), column('error', 'Error', 'string'),
    column('project', 'Project', 'string'), column('events', 'Events', 'number'),
    column('status', 'Status', 'string'), column('seen', 'Last seen', 'datetime'),
  ],
  rows: [
    issue('NESSIE-SERVER-1', 'Object.?', 'nessie-server', 4964, 5, 'ongoing'),
    issue('NESSIE-SERVER-B', 'POST /api/v1/messaging/threads/:threadId/read: HTTP 404', 'nessie-server', 1861, 52, 'ongoing'),
    issue('NESSIE-SERVER-A', 'GET /api/v1/agents/threads/:threadId/conversation: HTTP 404', 'nessie-server', 1604, 49, 'ongoing'),
    issue('NESSIE-SERVER-1S', 'GET /api/auth/landing-teams: HTTP 403', 'nessie-server', 165, 52),
    issue('NESSIE-SERVER-D', 'POST /api/local-inference/daemon/claim: HTTP 404', 'nessie-server', 64, 43, 'regressed'),
    issue('NESSIE-SERVER-G', 'POST /api/local-inference/daemon/challenge: HTTP 429', 'nessie-server', 55, 49),
    issue('NESSIE-ADMIN-6', 'ApiClientError: Agent not found', 'nessie-admin', 40, 50, 'regressed'),
    issue('NESSIE-SERVER-2', 'Object.error', 'nessie-server', 36, 44, 'ongoing'),
    issue('NESSIE-SERVER-13', 'POST /api/local-inference/daemon/personal-challenge: HTTP 429', 'nessie-server', 22, 50),
    issue('NESSIE-ADMIN-1Q', 'Error: HTTP Client Error with status code: 404', 'nessie-admin', 20, 38),
    issue('NESSIE-ADMIN-G', 'TypeError: Load failed', 'nessie-admin', 12, 48, 'regressed'),
    issue('NESSIE-ADMIN-K', 'Error: HTTP Client Error with status code: 403', 'nessie-admin', 10, 31),
    issue('NESSIE-SERVER-1C', 'GET /api/v1/integrations/dashboard-widgets/:id/data: HTTP 404', 'nessie-server', 8, 29),
    issue('NESSIE-MOBILE-4', 'Error: Network request failed', 'nessie-mobile', 6, 12),
  ],
}

const releases = {
  columns: [
    column('release', 'Release', 'string'), column('project', 'Project', 'string'),
    column('events', 'Events', 'number'), column('seen', 'Last seen', 'datetime'),
  ],
  rows: [
    ['3037ac568c2e8efd7d6583e34f5e5329c6f3e81f', 'nessie-server', 3790, 46],
    ['def67497baa04449d8fcebcd1471829fd3a33da0', 'nessie-server', 2412, 55],
    ['c46d5049682cb8f6044edbfef9fcb46a247b5068', 'nessie-server', 1986, 6],
    ['f1a5a843d622dd43614077cd5d5def2844f395e1', 'nessie-server', 240, 8],
    ['fcc8b5b93da1815686a2f24e6a981f0e77956611', 'nessie-server', 157, 51],
    ['a51350daf45cbf0769bf48c85d846e44f5affd8b', 'nessie-server', 129, 38],
    ['3037ac568c2e8efd7d6583e34f5e5329c6f3e81f', 'nessie-admin', 88, 43],
    ['0f18d8055b5421dcdf3be7d1f1213dbc9f1e3b0a', 'nessie-server', 77, 11],
  ].map(([release, project, events, minute]) => ({ release, project, events, seen: stamp(9, minute) })),
}

const projects = {
  columns: [column('project', 'Project', 'string'), column('events', 'Events', 'number'), column('crashes', 'Crashes', 'number')],
  rows: [
    { project: 'nessie-server', events: 7104, crashes: 9 }, { project: 'nessie-admin', events: 742, crashes: 3 },
    { project: 'nessie-mobile', events: 151, crashes: 1 }, { project: 'nessie-desktop', events: 71, crashes: 0 },
    { project: 'nessie-executor', events: 33, crashes: 0 }, { project: 'nessie-web', events: 12, crashes: 0 },
  ],
}

const issueColumns = (extra = []) => [
  { key: 'id', label: 'Issue', linkTo: 'url' }, { key: 'error', label: 'Error' },
  { key: 'project', label: 'Project' }, ...extra,
]
const note = 'Sentry ingestion resumed on 10 Nov. Earlier counts exclude events dropped during the quota limit.'

/** One entry per widget: its definition (without ids), its data and its large rect. */
const asBuilt = {
  title: 'Reliability',
  insights: [{ text: note, tone: 'info' }],
  widgets: [
    { rect: [0, 0, 6, 3], data: daily, spec: { kind: 'stat', binding: { value: 'events7d' }, presentation: {
      title: 'Error events, last 7 days', subtitle: 'Rolling 7 days · six projects',
      caption: 'All production errors, handled and unhandled.' } } },
    { rect: [6, 0, 6, 3], data: daily, spec: { kind: 'stat', binding: { value: 'crashes7d' }, presentation: {
      title: 'Crashes & uncaught errors, last 7 days', subtitle: 'Rolling 7 days · six projects',
      caption: 'Unhandled or fatal only; automatic HTTP 503 captures excluded.' } } },
    { rect: [0, 3, 12, 5], data: daily, spec: { kind: 'timeseries',
      binding: { x: 'day', series: [{ key: 'crashes', label: 'Crashes' }] }, presentation: {
        title: 'Crashes & uncaught errors, last 14 days', subtitle: 'Production only', legend: 'bottom',
        caption: 'Daily uncaught or fatal events across the six projects.' } } },
    { rect: [0, 8, 12, 10], data: issues, spec: { kind: 'table', binding: {
      columns: issueColumns([{ key: 'events', label: 'Events' }, { key: 'seen', label: 'Last seen' }]),
      sort: { key: 'events', direction: 'desc' }, maxRows: 12 }, presentation: {
      title: 'Most common open issues', subtitle: 'Production · last 14 days',
      caption: 'Unresolved issues ranked by event count.' } } },
    { rect: [0, 18, 12, 10], data: issues, spec: { kind: 'table', binding: {
      columns: issueColumns([{ key: 'status', label: 'Status' }, { key: 'events', label: 'Events' }, { key: 'seen', label: 'First seen' }]),
      maxRows: 12 }, presentation: {
      title: 'New and regressed errors', subtitle: 'Production · unresolved', caption: 'Issues that appeared or came back.' } } },
    { rect: [0, 28, 12, 10], data: releases, spec: { kind: 'table', binding: { columns: [
      { key: 'release', label: 'Release' }, { key: 'project', label: 'Project' },
      { key: 'events', label: 'Events' }, { key: 'seen', label: 'Last seen' },
    ], maxRows: 12 }, presentation: { title: 'Releases with production errors', subtitle: 'Six projects' } } },
  ],
}

const designed = {
  title: 'Reliability',
  insights: [{ text: note, tone: 'info' }],
  widgets: [
    { rect: [0, 0, 3, 4], data: daily, spec: { kind: 'stat', options: { icon: 'warning' },
      binding: { value: 'events7d', compareTo: 'eventsPrior7d', higherIsBetter: false, spark: 'events' },
      format: { kind: 'number', precision: 0 },
      presentation: { title: 'Error events', subtitle: 'Last 7 days', detail: 'Handled and unhandled' } } },
    { rect: [3, 0, 3, 4], data: daily, spec: { kind: 'stat', options: { icon: 'bolt' },
      binding: { value: 'crashes7d', compareTo: 'crashesPrior7d', higherIsBetter: false, spark: 'crashes' },
      presentation: { title: 'Crashes', subtitle: 'Last 7 days', detail: 'Unhandled or fatal', tone: 'danger' } } },
    { rect: [6, 0, 3, 4], data: daily, spec: { kind: 'stat', options: { icon: 'chart' }, binding: { value: 'openIssues' },
      presentation: { title: 'Open issues', subtitle: 'Unresolved', detail: 'Across six projects' } } },
    { rect: [9, 0, 3, 4], data: daily, spec: { kind: 'stat', options: { icon: 'server' }, binding: { value: 'releases' },
      presentation: { title: 'Releases with errors', subtitle: 'Last 14 days', detail: 'Production only' } } },
    { rect: [0, 4, 8, 8], data: daily, spec: { kind: 'timeseries', options: { shape: 'column', curve: 'linear', stacked: false },
      binding: { x: 'day', series: [{ key: 'crashes', label: 'Crashes' }] },
      presentation: { title: 'Crashes and uncaught errors', subtitle: 'Per day · production · last 14 days' } } },
    { rect: [8, 4, 4, 8], data: projects, spec: { kind: 'bar', options: { orientation: 'horizontal', stacked: false },
      binding: { category: 'project', series: [{ key: 'events', label: 'Events' }], sort: 'value_desc', limit: 6 },
      presentation: { title: 'Errors by project', subtitle: 'Last 7 days' } } },
    { rect: [0, 12, 7, 10], data: issues, spec: { kind: 'table', binding: {
      columns: [{ key: 'id', label: 'Issue', linkTo: 'url' }, { key: 'error', label: 'Error' },
        { key: 'events', label: 'Events', display: 'bar' }, { key: 'seen', label: 'Last seen' }],
      sort: { key: 'events', direction: 'desc' }, maxRows: 12 },
    presentation: { title: 'Most common open issues', subtitle: 'Ranked by events · last 14 days' } } },
    { rect: [7, 12, 5, 10], data: issues, spec: { kind: 'table', binding: {
      columns: [{ key: 'id', label: 'Issue', linkTo: 'url' },
        { key: 'status', label: 'Status', display: 'badge', tones: { new: 'info', regressed: 'warning', ongoing: 'neutral' } },
        { key: 'seen', label: 'First seen' }], maxRows: 12 },
    presentation: { title: 'New and regressed', subtitle: 'Unresolved' } } },
    { rect: [0, 22, 12, 8], data: releases, spec: { kind: 'table', binding: { columns: [
      { key: 'release', label: 'Release' }, { key: 'project', label: 'Project', display: 'badge' },
      { key: 'events', label: 'Events', display: 'bar' }, { key: 'seen', label: 'Last seen' },
    ], sort: { key: 'events', direction: 'desc' }, maxRows: 8 },
    presentation: { title: 'Releases with production errors', subtitle: 'Six projects' } } },
  ],
}

const weekly = {
  columns: [
    column('week', 'Week', 'datetime'), column('signups', 'Sign-ups', 'number'), column('active', 'Active', 'number'),
    column('churned', 'Churned', 'number'), column('revenue', 'Revenue', 'number'), column('target', 'Target', 'number'),
    column('priorRevenue', 'Prior revenue', 'number'), column('health', 'Health', 'string'),
    column('since', 'Since', 'datetime'), column('latency', 'Latency', 'number'),
  ],
  rows: [38, 44, 41, 52, 60, 57, 66, 73, 70, 82, 91, 104].map((signups, index) => ({
    week: new Date(Date.UTC(2026, 7, 24 + index * 7)).toISOString(), signups,
    active: 410 + index * 37 + (index % 3) * 12, churned: 9 + ((index * 5) % 7),
    revenue: 18400 + index * 2150 + (index % 2) * 900, target: 48000, priorRevenue: 16900 + index * 2000,
    health: index === 11 ? 'degraded' : 'operational', since: stamp(7, 12), latency: 180 + ((index * 37) % 90),
  })),
}
const plans = {
  columns: [column('plan', 'Plan', 'string'), column('seats', 'Seats', 'number'), column('mrr', 'MRR', 'number')],
  rows: [
    { plan: 'Team', seats: 412, mrr: 20600 }, { plan: 'Business', seats: 268, mrr: 18760 },
    { plan: 'Starter', seats: 196, mrr: 3920 }, { plan: 'Enterprise', seats: 88, mrr: 13200 },
    { plan: 'Trial', seats: 54, mrr: 0 },
  ],
}
const stat = (title, binding, presentation = {}, extra = {}) => ({
  kind: 'stat', binding, presentation: { title, ...presentation }, ...extra,
})

const showcase = {
  title: 'Every widget',
  insights: [
    { text: 'Revenue is 12% ahead of the same week last quarter.', tone: 'success' },
    { text: 'Latency rose after Tuesday\'s release; the status below is degraded.', tone: 'warning' },
  ],
  widgets: [
    { rect: [0, 0, 3, 4], data: weekly, spec: stat('Revenue', { value: 'revenue', compareTo: 'priorRevenue', spark: 'revenue' },
      { subtitle: 'This week', style: 'emphasis', status: { label: 'On track', tone: 'success' } },
      { format: { kind: 'currency', currency: 'GBP' }, options: { icon: 'revenue' } }) },
    { rect: [3, 0, 3, 4], data: weekly, spec: stat('Sign-ups', { value: 'signups', spark: 'signups' },
      { subtitle: 'This week', detail: 'New accounts' }, { options: { icon: 'users' } }) },
    { rect: [6, 0, 3, 4], data: weekly, spec: { kind: 'gauge', binding: { value: 'revenue', target: 'target' },
      format: { kind: 'currency', currency: 'GBP' }, presentation: { title: 'Quarter target', tone: 'accent' } } },
    { rect: [9, 0, 3, 4], data: weekly, spec: { kind: 'status', binding: { state: 'health', since: 'since',
      stateMap: { operational: 'ok', degraded: 'warning', down: 'failing' } }, presentation: { title: 'API health' } } },
    { rect: [0, 4, 6, 8], data: weekly, spec: { kind: 'timeseries', options: { shape: 'line', curve: 'monotone', stacked: false },
      binding: { x: 'week', series: [{ key: 'active', label: 'Active' }, { key: 'signups', label: 'Sign-ups' }, { key: 'churned', label: 'Churned' }] },
      presentation: { title: 'Accounts', subtitle: 'Weekly', legend: 'bottom' } } },
    { rect: [6, 4, 6, 8], data: weekly, spec: { kind: 'timeseries', options: { shape: 'area', curve: 'monotone', stacked: false },
      binding: { x: 'week', series: [{ key: 'revenue', label: 'Revenue' }] }, format: { kind: 'currency', currency: 'GBP' },
      presentation: { title: 'Revenue', subtitle: 'Weekly', caption: 'Recognised revenue, all plans.' } } },
    { rect: [0, 12, 4, 8], data: plans, spec: { kind: 'donut', binding: { category: 'plan', value: 'seats', sort: 'value_desc', limit: 8 },
      presentation: { title: 'Seats by plan', legend: 'right' } } },
    { rect: [4, 12, 4, 8], data: plans, spec: { kind: 'bar', options: { orientation: 'vertical', stacked: false },
      binding: { category: 'plan', series: [{ key: 'mrr', label: 'MRR' }], sort: 'value_desc', limit: 8 },
      format: { kind: 'currency', currency: 'GBP' }, presentation: { title: 'MRR by plan' } } },
    { rect: [8, 12, 4, 8], data: weekly, spec: { kind: 'scatter', binding: { x: 'signups', y: 'latency' },
      presentation: { title: 'Latency against sign-ups', tone: 'info' } } },
    { rect: [0, 20, 3, 4], data: weekly, state: 'stale', spec: stat('Stale number', { value: 'active' }, { subtitle: 'Refresh failed' }) },
    { rect: [3, 20, 3, 4], data: weekly, state: 'error', spec: stat('Unavailable', { value: 'active' }) },
    { rect: [6, 20, 3, 4], data: weekly, state: 'empty', spec: stat('No rows yet', { value: 'active' }) },
    { rect: [9, 20, 3, 4], data: weekly, state: 'loading', spec: stat('First refresh', { value: 'active' }) },
  ],
}

export const VISUAL_DESIGNS = { asBuilt, designed, showcase }
