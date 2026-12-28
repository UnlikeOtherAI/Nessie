/**
 * The Projects screens of the iOS and Android apps. The wire names match
 * `ProjectsSection` in `mobile/modules/nessie-chat/ios/Projects/ProjectsRoute.swift`.
 * Older phones that host the page advertise the ones they have in
 * `window.__nessieNativeShell.nativeProjects`.
 */
export const NATIVE_PROJECTS_SECTIONS = [
  'menu',
  'directory',
  'sharedBoard',
  'securityProject',
  'securityFinding',
  'overview',
  'board',
  'backlog',
  'insights',
  'docs',
  'tables',
  'dashboards',
  'dashboard',
  'architecture',
  'architectureFinding',
  'settings',
  'boardSettings',
  'knowledge',
  'search',
  'news',
  'feedback',
  'browserWindow',
] as const
export type NativeProjectsSection = typeof NATIVE_PROJECTS_SECTIONS[number]

const ID = '[^/?#]+'
const UUID = '[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}'
const PROJECT_ID = '(?!directory(?:/|$)|security(?:/|$)|shared-boards(?:/|$))[^/?#]+'

/** Order matters: literal routes precede the `:projectId` catch-all. */
export const NATIVE_PROJECTS_ROUTES: ReadonlyArray<{
  section: NativeProjectsSection
  pattern: RegExp
  besideList?: true
}> = [
  { section: 'directory', pattern: /^\/projects\/?$/, besideList: true },
  { section: 'menu', pattern: /^\/projects\/?$/ },
  { section: 'directory', pattern: /^\/projects\/directory\/?$/ },
  { section: 'sharedBoard', pattern: new RegExp(`^/projects/shared-boards/${ID}/?$`) },
  { section: 'securityFinding', pattern: new RegExp(`^/projects/security/${ID}/findings/${ID}/?$`) },
  { section: 'securityProject', pattern: new RegExp(`^/projects/security/${ID}/?$`) },
  { section: 'boardSettings', pattern: new RegExp(`^/projects/${PROJECT_ID}/boards/${ID}/settings/?$`) },
  { section: 'tables', pattern: new RegExp(`^/projects/${PROJECT_ID}/docs/tables(?:/(?:import|deleted|${ID}(?:/rows/${ID})?))?/?$`) },
  { section: 'docs', pattern: new RegExp(`^/projects/${PROJECT_ID}/docs(?:/(?:spaces/${ID}(?:/items/.+)?|folder/${ID}|${ID}))?/?$`) },
  { section: 'dashboard', pattern: new RegExp(`^/projects/${PROJECT_ID}/dashboards/${ID}(?:/designer(?:/(?:replies|tools)/${ID})?)?/?$`) },
  { section: 'dashboard', pattern: new RegExp(`^/channels/${ID}/threads/${ID}/dashboards/${ID}/?$`) },
  { section: 'dashboards', pattern: new RegExp(`^/projects/${PROJECT_ID}/dashboards/?$`) },
  { section: 'architectureFinding', pattern: new RegExp(`^/projects/${PROJECT_ID}/architecture/findings/${ID}/?$`) },
  { section: 'architecture', pattern: new RegExp(`^/projects/${PROJECT_ID}/architecture/?$`) },
  { section: 'board', pattern: new RegExp(`^/projects/${PROJECT_ID}/board/?$`) },
  { section: 'backlog', pattern: new RegExp(`^/projects/${PROJECT_ID}/backlog/?$`) },
  { section: 'insights', pattern: new RegExp(`^/projects/${PROJECT_ID}/insights/?$`) },
  { section: 'settings', pattern: new RegExp(`^/projects/${PROJECT_ID}/settings/?$`) },
  { section: 'overview', pattern: new RegExp(`^/projects/${PROJECT_ID}/?$`) },
  { section: 'knowledge', pattern: new RegExp(`^/knowledge-base(?:/(?:latest|shared-with-me|agents(?:/${ID}(?:/items/.+)?)?|spaces/${ID}(?:/items/.+)?|views/${ID}|pages/${ID}|tables(?:/(?:import|deleted|${ID}(?:/rows/${ID})?))?))?/?$`) },
  { section: 'knowledge', pattern: new RegExp(`^/documents/${ID}/${ID}/?$`) },
  { section: 'search', pattern: /^\/search\/?$/ },
  { section: 'news', pattern: /^\/news\/?$/ },
  { section: 'feedback', pattern: /^\/feedback\/?$/ },
  // One live cloud browser on its own, as Nessie Desktop pops it out of the conversation.
  { section: 'browserWindow', pattern: new RegExp(`^/browser-window/${UUID}/?$`) },
]

/** The Projects screen that owns an address, whether or not this build draws it. */
export function projectsSectionForLayout(path: string, besideList: boolean): NativeProjectsSection | null {
  const clean = path.split(/[?#]/)[0] ?? ''
  return NATIVE_PROJECTS_ROUTES.find(route => (besideList || !route.besideList) && route.pattern.test(clean))?.section
    ?? null
}

/** A review page (DeepTest): its tab, which review it shows, and the filters of its findings. */
const REVIEW_QUERY = ['tab', 'review', 'show', 'severity', 'track', 'by', 'in', 'q']

const ALLOWED_QUERY_KEYS: Readonly<Record<NativeProjectsSection, ReadonlySet<string>>> = {
  menu: new Set(),
  directory: new Set(['page', 'cursor', 'direction', 'limit']),
  sharedBoard: new Set(['task']),
  securityProject: new Set(REVIEW_QUERY),
  securityFinding: new Set(),
  overview: new Set(['board', 'task']),
  board: new Set(['board', 'task', 'view', 'assignee', 'type', 'archived']),
  backlog: new Set(['board', 'task']),
  insights: new Set(['board']),
  // `versionId` and `draftRevision` pin a file to one saved version, as an agent's instruction draft is read;
  // `wfPackage` and `wfFile` name a file of a wireframe.
  docs: new Set([
    'spaceId', 'pageId', 'view', 'sort', 'folder', 'versionId', 'draftRevision', 'wfPackage', 'wfFile',
  ]),
  tables: new Set(['view', 'sort', 'page', 'into', 'document', 'upload', 'sheet', 'headings', 'import', 'create']),
  dashboards: new Set(),
  dashboard: new Set(),
  architecture: new Set(REVIEW_QUERY),
  architectureFinding: new Set(),
  settings: new Set(['section', 'create', 'source', 'connect']),
  boardSettings: new Set(['tab', 'source', 'connect']),
  knowledge: new Set([
    'spaceId', 'pageId', 'view', 'sort', 'folder', 'research',
    'into', 'document', 'upload', 'sheet', 'headings', 'import', 'create', 'versionId', 'draftRevision',
    'wfPackage', 'wfFile',
  ]),
  search: new Set(['query', 'mode']),
  news: new Set(['tab']),
  feedback: new Set(),
  browserWindow: new Set(),
}

/** Whether the native Projects screen handles every query parameter on this address. */
export function nativeProjectsQueryAllowed(section: NativeProjectsSection, search: string): boolean {
  if (!search) return true
  const query = new URLSearchParams(search)
  const allowed = ALLOWED_QUERY_KEYS[section]
  for (const key of query.keys()) {
    if (!allowed.has(key) || query.getAll(key).length > 1) return false
  }
  const settingsSection = query.get('section')
  if (section === 'settings' && settingsSection !== null
    && !['general', 'people', 'boards', 'fields', 'computers', 'verification', 'sources'].includes(settingsSection)) {
    return false
  }
  const boardTab = query.get('tab')
  if (section === 'boardSettings' && boardTab !== null
    && !['general', 'columns', 'watchers', 'labels', 'types', 'sources', 'sharing'].includes(boardTab)) {
    return false
  }
  const view = query.get('view')
  if (section === 'board' && view !== null && !['board', 'cards', 'compact', 'lines', 'list'].includes(view)) return false
  return true
}
