export const ACTION_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
  'checkbox', 'radio', 'switch', 'option'])
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

export const readRouteTemplates = (source) => {
  const block = /SITE_AGENT_ROUTE_TEMPLATES\s*=\s*\[([\s\S]*?)\]/.exec(source)?.[1]
  if (!block) throw Object.assign(new Error('ROUTE_TEMPLATES_UNAVAILABLE'), { code: 'ROUTE_TEMPLATES_UNAVAILABLE' })
  return [...block.matchAll(/^\s*"([^"\r\n]+)"\s*,?\s*$/gm)].map((match) => match[1])
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const routeTemplateForPath = (pathname, templates) => {
  const specificity = (template) => template.split('/').reduce((score, segment) => score
    + (segment === '*' ? 0 : segment.startsWith(':') ? 1 : 2), 0)
  for (const template of [...templates].sort((left, right) => specificity(right) - specificity(left))) {
    const pattern = template.split('/').map((segment) => segment === '*' ? '.+'
      : segment.startsWith(':') ? '[^/]+' : escapeRegex(segment)).join('/')
    if (new RegExp(`^${pattern}/?$`).test(pathname)) return template
  }
  return null
}

export const routeSkipReason = (template) => {
  if (!template || !template.startsWith('/')) return 'unsupported'
  if (template === '/') return 'public_root'
  if (/^\/(?:admin\/personal\/security|settings\/security)(?:$|\/programs\/)/.test(template)
    || /^\/admin\/security(?:$|\/programs\/)/.test(template)) return 'security_controls'
  if (/^\/admin\/advanced\/(?:debug|push)(?:\/|$)/.test(template)) return 'security_diagnostics'
  if (/^\/(?:admin\/personal\/google|settings\/google)(?:\/|$)/.test(template)
    || /^\/comms\/accounts(?:\/|$)/.test(template)
    || /\/compose$/.test(template)) return 'credential_or_compose_flow'
  return null
}

export const isButtonCensusRouteAllowed = (template) => routeSkipReason(template) === null
export const isActionElement = (tagName, role, hasHref = false) => tagName.toLowerCase() === 'button'
  || ACTION_ROLES.has(role) || (tagName.toLowerCase() === 'a' && hasHref)
  || ['summary', 'input'].includes(tagName.toLowerCase())

/** Read-only census allowlist: standard auth redemption, app heartbeats and the current-page receipt only. */
export const resolveButtonCensusApiOrigin = (adminOrigin, configuredApiOrigin) => {
  if (configuredApiOrigin) {
    let parsed
    try { parsed = new URL(configuredApiOrigin) } catch { throw Object.assign(new Error('API_ORIGIN_INVALID'), { code: 'API_ORIGIN_INVALID' }) }
    if (parsed.protocol !== 'https:' || parsed.origin !== configuredApiOrigin || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw Object.assign(new Error('API_ORIGIN_INVALID'), { code: 'API_ORIGIN_INVALID' })
    }
    return parsed.origin
  }
  if (adminOrigin === 'https://app.nessie.works') return 'https://api.nessie.works'
  return adminOrigin
}

export const classifyButtonCensusRequest = (method, pathname, installationPublicId, requestOrigin,
  expectedOrigin, expectedApiOrigin = expectedOrigin) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return 'read'
  if (requestOrigin && ![expectedOrigin, expectedApiOrigin].includes(requestOrigin)) return 'blocked_write'
  if (!pathname.startsWith('/api/')) return 'blocked_write'
  if (method !== 'POST') return 'blocked_write'
  if (pathname === '/api/auth/refresh' || pathname === '/api/auth/debug-login/redeem') return 'auth_session'
  if (pathname === '/api/v1/identity/presence/heartbeat') return 'presence_heartbeat'
  if (pathname === '/api/v1/identity/push-surfaces/heartbeat') return 'push_surface_heartbeat'
  if (UUID.test(installationPublicId ?? '')
    && pathname === `/api/site-agent/embed/${installationPublicId}/page`) return 'page_sync'
  return 'blocked_write'
}

/** Safe diagnostics deliberately collapse paths to a non-identifying API family. */
export const buttonCensusRequestDiagnostic = (method, pathname, requestOrigin, adminOrigin, apiOrigin) => {
  const originClass = requestOrigin === apiOrigin ? 'api' : requestOrigin === adminOrigin ? 'admin'
    : requestOrigin ? 'third_party' : 'unknown'
  const knownApiFamilies = new Set(['identity', 'messaging', 'knowledge', 'tasks', 'workflows', 'inference',
    'billing-platform', 'finance', 'tables', 'executors', 'admin', 'agents', 'apps', 'auth', 'billing', 'channels', 'comms', 'computers',
    'documents', 'email-addresses', 'integrations', 'knowledge-base', 'mail', 'models', 'notifications', 'organisation',
    'people', 'phone-numbers', 'presence', 'projects', 'push-surfaces', 'search', 'sessions', 'site-agent',
    'site-agents', 'teams', 'telemetry', 'tools', 'usage', 'users'])
  const root = pathname.startsWith('/api/v1/') ? pathname.split('/')[3]
    : pathname.startsWith('/api/') ? pathname.split('/')[2] : ''
  const family = pathname === '/api/auth/refresh' ? 'auth_refresh'
    : pathname === '/api/auth/debug-login/redeem' ? 'auth_redeem'
      : pathname === '/api/v1/identity/presence/heartbeat' ? 'presence'
        : pathname === '/api/v1/identity/push-surfaces/heartbeat' ? 'push_heartbeat'
          : pathname.startsWith('/api/site-agent/') ? 'site_agent'
          : pathname.startsWith('/api/auth/') ? 'auth_other'
              : ['/api/v1/identity/presence/', '/api/v1/identity/push-surfaces/', '/api/site-agent/'].some((prefix) => pathname.startsWith(prefix))
                ? `api_${root}` : pathname.startsWith('/api/') && knownApiFamilies.has(root) ? `api_${root}`
                  : pathname.startsWith('/api/') ? 'api_other' : 'non_api'
  return `${originClass}:${method}:${family}`
}

/** Independent, in-memory browser inventory of enabled visible actions in the foremost page root. */
export const collectVisibleActionInventory = (page) => page.evaluate((actionRoles) => {
  const actionRoleSet = new Set(actionRoles)
  const visible = (element) => {
    if (!(element instanceof HTMLElement) || element.closest(
      '[hidden], [inert], [aria-hidden="true"], [data-nessie-site-agent-ignore], [data-nessie-assistant-panel], [data-nessie-private]')) return false
    for (let current = element; current; current = current.parentElement) {
      const style = getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false
    }
    return element.getClientRects().length > 0
  }
  const overlays = [...document.querySelectorAll('dialog[open], [popover], [role="dialog"], [role="menu"], [role="listbox"]')]
    .filter((element) => visible(element) && !element.querySelector('[data-nessie-assistant-panel]')
      && (element.getAttribute('role') !== 'listbox'
        || ['absolute', 'fixed'].includes(getComputedStyle(element).position)))
  const points = (element) => {
    const rect = element.getBoundingClientRect()
    const left = Math.max(0, rect.left), right = Math.min(document.documentElement.clientWidth, rect.right)
    const top = Math.max(0, rect.top), bottom = Math.min(document.documentElement.clientHeight, rect.bottom)
    if (right <= left || bottom <= top) return []
    const x = (fraction) => left + (right - left) * fraction
    const y = (fraction) => top + (bottom - top) * fraction
    return [[.5, .5], [.25, .25], [.75, .25], [.25, .75], [.75, .75]]
      .map(([horizontal, vertical]) => ({ x: x(horizontal), y: y(vertical) }))
  }
  const foremostOverlay = (candidates) => {
    if (!candidates.length || typeof document.elementsFromPoint !== 'function') return null
    const candidateSet = new Set(candidates)
    const coveredBy = new Map(candidates.map((element) => [element, new Set()]))
    const foregroundAtPoint = new Set()
    for (const subject of candidates) {
      for (const point of points(subject)) {
        const stack = [], seen = new Set()
        for (const hit of document.elementsFromPoint(point.x, point.y)) {
          for (let node = hit; node; node = node.parentElement) {
            if (candidateSet.has(node) && !seen.has(node)) { stack.push(node); seen.add(node) }
          }
        }
        const foreground = stack[0]
        if (!foreground) continue
        foregroundAtPoint.add(foreground)
        if (foreground !== subject) coveredBy.get(foreground).add(subject)
        for (let index = 0; index < stack.length; index++) {
          for (const covered of stack.slice(index + 1)) coveredBy.get(stack[index]).add(covered)
        }
      }
    }
    const winners = candidates.filter((element) => foregroundAtPoint.has(element)
      && !candidates.some((other) => other !== element && coveredBy.get(other).has(element)))
    return winners.length === 1 ? winners[0] : null
  }
  let root = document.body
  let rootStatus = 'resolved'
  if (overlays.length) {
    const openDialogs = [...document.querySelectorAll('dialog[open]')]
    const supportsModalSelector = globalThis.CSS?.supports('selector(:modal)') ?? false
    if (openDialogs.length && !supportsModalSelector) rootStatus = 'unavailable'
    else {
      const modalDialogs = openDialogs.filter((dialog) => dialog.matches(':modal'))
      if (modalDialogs.length) {
        const modal = foremostOverlay(modalDialogs)
        if (!modal) rootStatus = 'ambiguous'
        else overlays.splice(0, overlays.length, ...overlays.filter((element) => element === modal || modal.contains(element)))
      }
      if (rootStatus === 'resolved') root = foremostOverlay(overlays) ?? (overlays.length ? null : document.body)
      if (!root) rootStatus = 'ambiguous'
    }
  }
  if (rootStatus !== 'resolved') return { rootStatus, controls: [], unnamed: 0, disabled: 0,
    menuTriggers: 0, scrollables: [], links: [], rootRole: null }
  const inViewport = (element) => {
    const rect = element.getBoundingClientRect()
    let left = 0, top = 0, right = innerWidth, bottom = innerHeight
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), clip = parent.getBoundingClientRect()
      if (['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX)) {
        left = Math.max(left, clip.left); right = Math.min(right, clip.right)
      }
      if (['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY)) {
        top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom)
      }
    }
    return rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right
  }
  const roleOf = (element) => element.getAttribute('role')
    || (element instanceof HTMLAnchorElement ? 'link'
      : element instanceof HTMLButtonElement || ['BUTTON', 'SUMMARY'].includes(element.tagName)
        || (element instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(element.type)) ? 'button'
        : element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type) ? element.type : '')
  const visibleLabelText = (element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const parts = []
    let node
    while ((node = walker.nextNode()) && parts.length < 100) {
      const parent = node.parentElement
      if (parent && !parent.closest('script, style, template, input, textarea, select, option, [contenteditable]')
        && visible(parent)) parts.push(node.textContent ?? '')
    }
    return parts.join(' ')
  }
  const normalizedName = (value) => value.replace(/\s+/g, ' ').trim().slice(0, 160)
  const nameOf = (element) => {
    const labelled = element.getAttribute('aria-label')
    if (labelled) return normalizedName(labelled)
    const references = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)).filter((label) => label && visible(label))
    if (references.length) return normalizedName(references.map(visibleLabelText).join(' '))
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
      const labels = [...(element.labels ?? [])].filter(visible).map(visibleLabelText).join(' ')
      if (labels) return normalizedName(labels)
    }
    if (element.isContentEditable || element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return ''
    return normalizedName(visibleLabelText(element))
  }
  const selector = 'button, a[href], input[type="button"], input[type="submit"], input[type="reset"],'
    + ' input[type="checkbox"], input[type="radio"], summary,'
    + ' [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"],'
    + ' [role="menuitemradio"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"]'
  const candidates = [...root.querySelectorAll(selector)].filter((element) => visible(element)
    && (element instanceof HTMLButtonElement || actionRoleSet.has(roleOf(element))
      || (element instanceof HTMLAnchorElement && element.hasAttribute('href'))
      || element instanceof HTMLInputElement && ['button', 'submit', 'reset', 'checkbox', 'radio'].includes(element.type)
      || element.tagName === 'SUMMARY'))
  const enabled = (element) => !(element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true')
  const structuralPath = (element) => {
    const parts = []
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const siblings = node.parentElement ? [...node.parentElement.children] : []
      parts.push(`${node.tagName.toLowerCase()}:${siblings.indexOf(node)}`)
    }
    return parts.reverse().join('/')
  }
  const controls = candidates.filter(enabled).map((element) => ({ role: roleOf(element), name: nameOf(element), operations: ['click'],
    identity: `${structuralPath(element)}|${roleOf(element)}|${nameOf(element)}`,
    menuTrigger: element.getAttribute('aria-haspopup') === 'menu', onscreen: inViewport(element) }))
  const scrollables = [root, ...root.querySelectorAll('*')].filter((element) => element instanceof HTMLElement && visible(element)
    && element.scrollHeight > element.clientHeight + 2 && ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
    .map((element, index) => {
      const rect = element.getBoundingClientRect()
      return { index, top: element.scrollTop, max: Math.max(0, element.scrollHeight - element.clientHeight),
        x: Math.max(1, Math.min(innerWidth - 1, rect.left + rect.width / 2)),
        y: Math.max(1, Math.min(innerHeight - 1, rect.top + Math.min(rect.height / 2, innerHeight / 2))) }
    })
  const links = [...root.querySelectorAll('a[href]')].filter((element) => visible(element) && inViewport(element))
    .map((element) => element.href)
  return { rootStatus, controls, unnamed: controls.filter(({ name }) => !name).length,
    disabled: candidates.length - controls.length, menuTriggers: controls.filter(({ menuTrigger }) => menuTrigger).length,
    scrollables, links, rootRole: root.getAttribute('role') ?? (root.tagName === 'BODY' ? 'body' : 'dialog') }
}, [...ACTION_ROLES])

/** Strict multiset comparison; returned receipts contain counts and status only. */
export const compareAdvertisedActions = (snapshot, inventory) => {
  if (inventory?.rootStatus && inventory.rootStatus !== 'resolved') {
    return { status: 'partial', code: 'FOREGROUND_ROOT_UNRESOLVED', expected: inventory.controls.length, matched: 0 }
  }
  if (snapshot?.status !== 'observed' || !snapshot.value || typeof snapshot.value !== 'object') {
    return { status: 'failed', code: 'PAGE_INSPECT_FAILED', expected: inventory.controls.length, matched: 0 }
  }
  if (snapshot.value.truncated === true || snapshot.value.capabilityStatus !== 'ready') {
    return { status: 'partial', code: 'OBSERVATION_TRUNCATED', expected: inventory.controls.length, matched: 0 }
  }
  if (inventory.unnamed > 0) {
    return { status: 'failed', code: 'UNNAMED_VISIBLE_ACTION', expected: inventory.controls.length, matched: 0 }
  }
  const observed = Array.isArray(snapshot.value.controls) ? snapshot.value.controls : []
  const refs = observed.map(({ ref }) => ref)
  if (refs.some((ref) => typeof ref !== 'string' || !ref) || new Set(refs).size !== refs.length) {
    return { status: 'failed', code: 'INVALID_CONTROL_REF', expected: inventory.controls.length, matched: 0 }
  }
  const used = new Set()
  for (const expected of inventory.controls) {
    const index = observed.findIndex((actual, actualIndex) => !used.has(actualIndex)
      && actual.role === expected.role && actual.name === expected.name && actual.disabled !== true
      && actual.operations?.includes('click'))
    if (index < 0) return { status: 'failed', code: 'ACTION_NOT_ADVERTISED', expected: inventory.controls.length,
      matched: used.size }
    used.add(index)
  }
  const actionable = observed.filter((actual) => ACTION_ROLES.has(actual.role) && actual.disabled !== true
    && actual.operations?.includes('click'))
  if (actionable.length !== inventory.controls.length) return { status: 'failed', code: 'UNSCOPED_ADVERTISED_ACTION',
    expected: inventory.controls.length, matched: used.size }
  return { status: 'passed', expected: inventory.controls.length, matched: used.size }
}

/** Match by the same role/name multiset ordering as the independent parity check. Identities stay in memory. */
export const mapObservedActionRefs = (snapshot, inventory) => {
  if (compareAdvertisedActions(snapshot, inventory).status !== 'passed') return new Map()
  const observed = snapshot?.status === 'observed' && Array.isArray(snapshot.value?.controls)
    ? snapshot.value.controls : []
  const used = new Set()
  const mapping = new Map()
  const orderedControls = [...inventory.controls].sort((left, right) => Number(right.onscreen) - Number(left.onscreen))
  for (const expected of orderedControls) {
    const index = observed.findIndex((actual, actualIndex) => !used.has(actualIndex)
      && actual.role === expected.role && actual.name === expected.name && actual.disabled !== true
      && actual.operations?.includes('click') && typeof actual.ref === 'string' && actual.ref.length > 0)
    if (index < 0) continue
    used.add(index)
    if (expected.identity) mapping.set(expected.identity, observed[index].ref)
  }
  return mapping
}

/** Keep duplicate accessible names distinct, and make any finite-bound remainder explicit. */
export const planMenuTriggerWalk = (controls, attempted, maximum) => {
  const triggers = controls.filter((control) => control.menuTrigger)
  const identityCounts = new Map()
  for (const { identity } of triggers) if (identity) identityCounts.set(identity, (identityCounts.get(identity) || 0) + 1)
  const unresolvedIdentity = triggers.filter((control) => !control.identity || !control.name
    || identityCounts.get(control.identity) !== 1).map(({ identity }) => identity ?? '')
  const pending = triggers.filter((control) => control.identity && control.name
    && identityCounts.get(control.identity) === 1 && !attempted.has(control.identity))
  const selected = pending.slice(0, maximum)
  return { selected, unresolved: unresolvedIdentity.length, remaining: Math.max(0, pending.length - selected.length) }
}
