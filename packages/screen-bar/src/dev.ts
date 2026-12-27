/**
 * The Dev screens of the iOS and Android apps. The wire names match `DevSection`
 * in `mobile/modules/nessie-chat/ios/DevRoute.swift`. Older phones that host the
 * page advertise the ones they have in `window.__nessieNativeShell.nativeDev`.
 */
export const NATIVE_DEV_SECTIONS = ['work', 'ticket', 'sessionLog', 'machines', 'machine', 't3Session',
  'menu', 'session', 'build', 'failingCI', 'models', 'fleetDashboard', 'deepTest', 'deepAgreement',
  'deepExample'] as const
export type NativeDevSection = typeof NATIVE_DEV_SECTIONS[number]

const ID = '[^/?#]+'

/** Order matters: named routes precede the two-segment session address. */
export const NATIVE_DEV_ROUTES: ReadonlyArray<{ section: NativeDevSection; pattern: RegExp; besideList?: true }> = [
  { section: 'work', pattern: /^\/dev\/?$/, besideList: true },
  { section: 'menu', pattern: /^\/dev\/?$/ },
  { section: 'work', pattern: /^\/dev\/work\/?$/ },
  { section: 'sessionLog', pattern: new RegExp(`^/dev/work/${ID}/sessions/${ID}/?$`) },
  { section: 'ticket', pattern: new RegExp(`^/dev/work/${ID}/?$`) },
  { section: 'machines', pattern: /^\/dev\/machines\/?$/ },
  { section: 'machine', pattern: new RegExp(`^/dev/computers/${ID}/?$`) },
  { section: 't3Session', pattern: new RegExp(`^/dev/t3/${ID}/${ID}/?$`) },
  { section: 'build', pattern: new RegExp('^/dev/builds/' + ID + '/?$') },
  { section: 'failingCI', pattern: /^\/dev\/failing-ci\/?$/ },
  { section: 'models', pattern: /^\/dev\/model-preferences\/?$/ },
  { section: 'deepTest', pattern: /^\/dev\/deeptest\/?$/ },
  { section: 'deepAgreement', pattern: /^\/dev\/deeptest\/agreement\/?$/ },
  { section: 'deepExample', pattern: new RegExp('^/dev/deeptest/example(/findings/' + ID + ')?/?$') },
  { section: 'fleetDashboard', pattern: /^\/dev\/builderella\/?$/ },
  { section: 'session', pattern: new RegExp('^/dev/(?!work/|t3/|deeptest/|machines/|computers/|builds/)' + ID + '/' + ID + '/?$') },
]

/** The screen that owns an address, whether or not this build draws it. */
export function devSectionForLayout(path: string, besideList: boolean): NativeDevSection | null {
  const clean = path.split(/[?#]/)[0] ?? ''
  return NATIVE_DEV_ROUTES.find(route => (besideList || !route.besideList) && route.pattern.test(clean))?.section
    ?? null
}

export function nativeDevQueryAllowed(section: NativeDevSection, search: string): boolean {
  const query = new URLSearchParams(search)
  const view = query.get('view')
  const source = query.get('source')
  if (query.getAll('view').length > 1 || query.getAll('source').length > 1) return false
  if (section === 'fleetDashboard') {
    return query.size === 0 || (query.size === 1 && /^flt_[a-f0-9]{32}$/.test(query.get('fleet') ?? ''))
  }
  // The access banner deep-links to the identity check; the screen reads which part to open.
  if (section === 'deepTest') {
    return query.size === 0 || (query.size === 1 && query.get('access') === 'identity')
  }
  if ([...query.keys()].some(name => name !== 'view' && name !== 'source')) return false
  if (section === 'session') return !query.has('view') && (source === null
    || ['codex', 'claude', 'terminal', 'local-t3'].includes(source))
  if (source !== null && (!['all', 'codex', 'claude', 't3'].includes(source)
    || (section !== 'work' && !(section === 'machine' && view === 'sessions')))) return false
  if (section === 'work') return view === null || view === 'open' || view === 'done'
  if (section === 'machines') return view === null || ['capacity', 'monitor', 'builds'].includes(view)
  if (section === 'machine') return view === null || ['monitor', 'sessions', 'availability'].includes(view)
  return query.size === 0
}
