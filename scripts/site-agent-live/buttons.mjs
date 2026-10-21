// Manual-only, read-only census. Uses installed Chrome's published WebMCP API; never a fake page API.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startGrantIntake } from './intake.mjs'
import { liveResponseReceipt } from './requests.mjs'
import { buttonCensusRequestDiagnostic, classifyButtonCensusRequest, collectVisibleActionInventory,
  compareAdvertisedActions, isButtonCensusRouteAllowed, mapObservedActionRefs, planMenuTriggerWalk,
  readRouteTemplates, resolveButtonCensusApiOrigin, routeSkipReason, routeTemplateForPath } from './button-census.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const origin = process.env.SITE_AGENT_LIVE_ADMIN_ORIGIN || 'https://app.nessie.works'
const expectedTeam = process.env.SITE_AGENT_LIVE_TEAM || 'UnlikeOtherAI'
const configuredApiOrigin = process.env.SITE_AGENT_LIVE_API_ORIGIN
const evidence = process.env.SITE_AGENT_LIVE_BUTTONS_EVIDENCE_DIR
const languages = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']
const safePath = (value) => resolve(value)
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const toolNames = new Set(['page_inspect', 'page_click', 'page_scroll'])
const state = { status: 'starting', selectedTeamVerified: false, browserErrors: 0, blockedWrites: 0,
  blockedWriteCategories: {},
  requests: { read: 0, auth_session: 0, presence_heartbeat: 0, push_surface_heartbeat: 0, page_sync: 0 },
  routes: [], failures: [], routeLimitReached: false }
let browser, intake, page, evidenceReady = false, installationPublicId = null
let stage = 'configuration', apiOrigin = origin
const copies = new Map()
const routeReceipts = new Map()
const pendingReceipts = new Set()
const discoveredHrefs = new Set()
let routeLimitReached = false
const fail = (code) => { throw Object.assign(new Error(code), { code }) }
const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const safeErrorNames = new Set(['AbortError', 'Error', 'RangeError', 'ReferenceError', 'SyntaxError', 'TimeoutError', 'TypeError', 'URIError'])
const errorName = (error) => safeErrorNames.has(error?.name) ? error.name : 'OtherError'
const safeToolErrors = new Set(['busy', 'cancelled', 'covered', 'dispatch_threw', 'frame_hidden', 'help_unavailable',
  'invalid_arguments', 'invalid_tool', 'native_execution_failed', 'native_result_invalid', 'page_changed', 'page_unavailable',
  'result_too_large', 'stale_capability', 'stale_page', 'stale_target', 'target_changed_during_gesture',
  'unsupported_field', 'unsupported_option', 'value_reverted'])
const toolErrorCategory = (result) => safeToolErrors.has(result?.error) ? result.error : 'other'
const recordFailure = (template, code, failureStage, error) => {
  state.failures.push({ routeTemplate: template, code, stage: failureStage,
    ...(error ? { errorName: errorName(error) } : {}) })
  if (page) {
    try {
      const receipt = routeReceipts.get(new URL(page.url()).pathname)
      if (receipt?.template === template && receipt.status === 'passed') receipt.status = 'partial'
    } catch { /* route failures are retained even when the browser has no current URL */ }
  }
}
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const translated = (namespace, key, values = {}) => new RegExp(`^(?:${languages.map((language) => {
  let text = key.split('.').reduce((current, part) => current?.[part], copies.get(`${language}:${namespace}`))
  if (typeof text !== 'string') fail('COPY_UNAVAILABLE')
  for (const [name, value] of Object.entries(values)) text = text.replaceAll(`{{${name}}}`, value)
  return escape(text)
}).join('|')})$`)

const checkpoint = async () => {
  await Promise.allSettled([...pendingReceipts])
  const routes = [...routeReceipts.values()].map(({ template, ...receipt }) => ({ routeTemplate: template, ...receipt }))
  await writeFile(resolve(evidence, 'buttons.json'), `${JSON.stringify({ ...state, routes }, null, 2)}\n`, { mode: 0o600 })
}
const report = async (status, fields = {}) => {
  state.status = status
  Object.assign(state, fields)
  if (evidenceReady) await checkpoint()
  console.log(JSON.stringify({ status, ...(fields.routeCount !== undefined ? { routeCount: fields.routeCount } : {}) }))
}

const verifyTeam = async () => {
  const button = page.getByRole('button', { name: translated('shell', 'teams.switch') }).first()
  await button.waitFor({ timeout: 45_000 })
  const title = await button.getAttribute('title')
  if (!translated('shell', 'teams.named', { name: expectedTeam }).test(title || '')) fail('SELECTED_TEAM_MISMATCH')
  state.selectedTeamVerified = true
}

const nativeCall = async (name, args = {}) => {
  if (!toolNames.has(name)) fail('UNAPPROVED_WEBMCP_TOOL')
  let result
  try {
    result = await page.evaluate(async ({ name, args }) => {
      const context = document.modelContext
      if (!context?.getTools || !context?.executeTool) return { status: 'unsupported', error: 'native_unavailable' }
      const registered = await context.getTools()
      const tool = registered.find((item) => item.name === `nessie_site_agent.${name}`)
      if (!tool) return { status: 'unsupported', error: 'native_tool_missing' }
      const raw = await context.executeTool(tool, args, { signal: new AbortController().signal })
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw }
      catch { return { status: 'failed', error: 'native_result_invalid' } }
    }, { name, args })
  } catch (error) {
    throw Object.assign(new Error('NATIVE_TOOL_EXECUTION_FAILED'), { code: 'NATIVE_TOOL_EXECUTION_FAILED',
      name: errorName(error) })
  }
  if (result?.status === 'unsupported') fail(result.error === 'native_unavailable'
    ? 'NATIVE_WEBMCP_UNAVAILABLE' : 'NATIVE_PAGE_TOOL_MISSING')
  if (result?.status !== 'observed' && result?.status !== 'dispatched') {
    const key = `${name}:${typeof result?.status === 'string' ? result.status : 'invalid'}:${toolErrorCategory(result)}`
    state.nativeToolFailures ??= {}
    state.nativeToolFailures[key] = (state.nativeToolFailures[key] || 0) + 1
  }
  return result
}

const waitForNativeTools = async () => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const names = await page.evaluate(async () => {
      const context = document.modelContext
      if (!context?.getTools || !context?.executeTool) return []
      return (await context.getTools()).map((tool) => tool.name)
    })
    if (names.includes('nessie_site_agent.page_inspect') && names.includes('nessie_site_agent.page_click')
      && names.includes('nessie_site_agent.page_scroll')) return
    await pause(200)
  }
  fail('NATIVE_PAGE_TOOL_MISSING')
}

const nativeAvailabilityDiagnostics = async () => {
  try {
    return await page.evaluate(async () => {
      const context = document.modelContext
      const apiAvailable = Boolean(context?.getTools && context?.executeTool)
      if (!apiAvailable) return { hostApiAvailable: false, siteAgentToolPrefixPresent: false, requiredToolsPresent: false }
      try {
        const tools = await context.getTools()
        const names = new Set(Array.isArray(tools) ? tools.map((tool) => tool?.name) : [])
        const siteAgentToolPrefixPresent = [...names].some((name) => typeof name === 'string' && name.startsWith('nessie_site_agent.'))
        return { hostApiAvailable: true, siteAgentToolPrefixPresent,
          requiredToolsPresent: ['page_inspect', 'page_click', 'page_scroll']
            .every((name) => names.has(`nessie_site_agent.${name}`)) }
      } catch { return { hostApiAvailable: true, siteAgentToolPrefixPresent: false, requiredToolsPresent: false } }
    })
  } catch { return { hostApiAvailable: false, siteAgentToolPrefixPresent: false, requiredToolsPresent: false } }
}

const inventorySignature = (inventory) => JSON.stringify({ rootStatus: inventory.rootStatus, controls: inventory.controls,
  unnamed: inventory.unnamed, disabled: inventory.disabled, scrollables: inventory.scrollables.map(({ top, max }) => [top, max]),
  rootRole: inventory.rootRole })

const checkViewport = async (template) => {
  let inventory, snapshot, check, stable = false, attempts = 0
  while (attempts < 2) {
    attempts++
    const before = await collectVisibleActionInventory(page)
    const observed = await nativeCall('page_inspect', { limit: 200 })
    const after = await collectVisibleActionInventory(page)
    const firstCheck = compareAdvertisedActions(observed, before)
    const secondCheck = compareAdvertisedActions(observed, after)
    if (inventorySignature(before) === inventorySignature(after)
      && firstCheck.status === secondCheck.status && firstCheck.code === secondCheck.code) {
      inventory = after; snapshot = observed; check = secondCheck; stable = true; break
    }
    if (attempts < 2) await page.waitForTimeout(150)
  }
  if (!stable) {
    inventory = await collectVisibleActionInventory(page)
    snapshot = { status: 'failed' }
    check = { status: 'partial', code: 'UNSTABLE_PAGE_OBSERVATION', expected: inventory.controls.length, matched: 0 }
  }
  for (const href of inventory.links) discoveredHrefs.add(href)
  const routeKey = new URL(page.url()).pathname
  const receipt = routeReceipts.get(routeKey)
    ?? { template, scans: 0, expectedActions: 0, matchedActions: 0, menusOpened: 0, status: 'passed' }
  receipt.scans++
  receipt.stableRechecks = (receipt.stableRechecks || 0) + attempts - 1
  receipt.expectedActions += check.expected
  receipt.matchedActions += check.matched
  if (check.status !== 'passed') {
    receipt.status = check.status
    recordFailure(template, check.code, 'page_inspection')
  }
  routeReceipts.set(routeKey, receipt)
  return { inventory, snapshot, check }
}

const MAX_MENU_TRIGGERS_PER_ROUTE = 40
const inspectMenus = async (template) => {
  const attempted = new Set()
  let remainingBudget = MAX_MENU_TRIGGERS_PER_ROUTE
  let partialRecorded = false
  while (remainingBudget > 0) {
    const { inventory, snapshot } = await checkViewport(template)
    const plan = planMenuTriggerWalk(inventory.controls, attempted, remainingBudget)
    if (plan.unresolved && !partialRecorded) {
      recordFailure(template, 'MENU_TRIGGER_IDENTITY_UNRESOLVED', 'menu_inspection')
      partialRecorded = true
    }
    if (!plan.selected.length) {
      if (plan.remaining) recordFailure(template, 'MENU_TRIGGER_BOUND_REACHED', 'menu_inspection')
      return
    }
    const refs = mapObservedActionRefs(snapshot, inventory)
    const trigger = plan.selected[0]
    attempted.add(trigger.identity)
    remainingBudget--
    if (!trigger.onscreen) {
      recordFailure(template, 'MENU_TRIGGER_OFFSCREEN', 'menu_inspection')
      continue
    }
    const ref = refs.get(trigger.identity)
    if (!ref) {
      recordFailure(template, 'MENU_TRIGGER_NOT_ADVERTISED', 'menu_inspection')
      continue
    }
    const opened = await nativeCall('page_click', { ref })
    if (opened.status !== 'dispatched') {
      recordFailure(template, 'MENU_OPEN_FAILED', 'menu_inspection')
      continue
    }
    try {
      await page.waitForTimeout(80)
      const menu = await checkViewport(template)
      const receipt = routeReceipts.get(new URL(page.url()).pathname)
      if (receipt) receipt.menusOpened++
      if (menu.inventory.rootStatus !== 'resolved' || !menu.inventory.rootRole?.includes('menu')) {
        recordFailure(template, 'MENU_NOT_FOREGROUND', 'menu_inspection')
      }
    } finally {
      await page.keyboard.press('Escape').catch(() => undefined)
      await page.waitForTimeout(50)
    }
    if (plan.remaining && remainingBudget === 0) {
      recordFailure(template, 'MENU_TRIGGER_BOUND_REACHED', 'menu_inspection')
      return
    }
  }
  const { inventory } = await checkViewport(template)
  if (inventory.controls.some((control) => control.menuTrigger && !attempted.has(control.identity))) {
    recordFailure(template, 'MENU_TRIGGER_BOUND_REACHED', 'menu_inspection')
  }
}

const scrollPage = async (template) => {
  let previous = ''
  for (let step = 0; step < 32; step++) {
    const { inventory } = await checkViewport(template)
    const current = JSON.stringify(inventory.scrollables.map(({ top, max }) => [top, max]))
    if (current === previous || !inventory.scrollables.some(({ top, max }) => max - top > 2)) return
    previous = current
    const native = await nativeCall('page_scroll', { direction: 'down', amount: 1400 })
    if (native.status !== 'dispatched') recordFailure(template, 'PAGE_SCROLL_FAILED', 'scrolling')
    await page.waitForTimeout(35)
    let after = await collectVisibleActionInventory(page)
    if (JSON.stringify(after.scrollables.map(({ top, max }) => [top, max])) === current) {
      const target = after.scrollables.find(({ top, max }) => max - top > 2)
      if (!target) return
      await page.mouse.move(target.x, target.y)
      await page.mouse.wheel(0, 1100)
      await page.waitForTimeout(35)
      after = await collectVisibleActionInventory(page)
      if (JSON.stringify(after.scrollables.map(({ top, max }) => [top, max])) === current) return
    }
  }
}

const hasSensitiveQuery = (href) => {
  const url = new URL(href)
  return [...url.searchParams.keys()].some((key) => /code|token|secret|auth|authorize|credential|session|state/i.test(key))
}

try {
  if (process.env.CI) fail('MANUAL_ONLY')
  const app = new URL(origin)
  if (app.origin !== origin || app.protocol !== 'https:') fail('ADMIN_ORIGIN_INVALID')
  apiOrigin = resolveButtonCensusApiOrigin(origin, configuredApiOrigin)
  state.apiOriginClass = apiOrigin === origin ? 'same_origin' : 'separate_origin'
  if (!evidence) fail('EVIDENCE_DIRECTORY_REQUIRED')
  const evidencePath = safePath(evidence)
  const relativeEvidence = relative(root, evidencePath)
  if (!relativeEvidence || (!relativeEvidence.startsWith('..') && !isAbsolute(relativeEvidence))
    || evidencePath.split(/[\\/]/).includes('.worktrees')) fail('EVIDENCE_MUST_BE_OUTSIDE_WORKTREES')
  if (process.env.DEBUG || process.env.PWDEBUG) fail('DEBUG_LOGGING_FORBIDDEN')
  for (const language of languages) for (const namespace of ['common', 'shell']) {
    copies.set(`${language}:${namespace}`, JSON.parse(await readFile(
      resolve(root, `admin/src/i18n/locales/${language}/${namespace}.json`), 'utf8')))
  }
  const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const templates = readRouteTemplates(await readFile(resolve(root, 'packages/schemas/src/site-agent-routes.ts'), 'utf8'))
  const excludedTemplates = templates.filter((template) => routeSkipReason(template))
    .map((routeTemplate) => ({ routeTemplate, reason: routeSkipReason(routeTemplate) }))
  const allowedTemplates = templates.filter(isButtonCensusRouteAllowed)
  await mkdir(evidencePath, { recursive: true, mode: 0o700 })
  evidenceReady = true
  const { chromium } = await import('playwright-core')
  stage = 'browser_initialization'
  browser = await chromium.launch({ headless: true, args: ['--enable-features=WebMCP,WebMCPTesting'],
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }) })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB', serviceWorkers: 'block' })
  context.on('response', (response) => {
    const task = (async () => {
      if (new URL(response.url()).pathname !== '/api/site-agent/pilot') return
      const result = await liveResponseReceipt(response)
      if (result?.pilot?.installationPublicId && UUID.test(result.pilot.installationPublicId)) {
        installationPublicId = result.pilot.installationPublicId
      }
    })().catch(() => { state.receiptErrors = (state.receiptErrors || 0) + 1 })
    pendingReceipts.add(task); void task.finally(() => pendingReceipts.delete(task))
  })
  await context.route('**/*', async (route) => {
    const request = route.request()
    const requestUrl = new URL(request.url())
    const category = classifyButtonCensusRequest(request.method(), requestUrl.pathname, installationPublicId,
      requestUrl.origin, origin, apiOrigin)
    if (category === 'blocked_write') {
      state.blockedWrites++
      const diagnostic = buttonCensusRequestDiagnostic(request.method(), requestUrl.pathname, requestUrl.origin, origin, apiOrigin)
      state.blockedWriteCategories[diagnostic] = (state.blockedWriteCategories[diagnostic] || 0) + 1
      await route.abort('blockedbyclient').catch(() => undefined)
      return
    }
    state.requests[category] = (state.requests[category] || 0) + 1
    await route.continue().catch(() => { state.routeErrors = (state.routeErrors || 0) + 1 })
  })
  page = await context.newPage()
  page.setDefaultTimeout(45_000)
  page.on('pageerror', () => { state.browserErrors++ })

  stage = 'login_page'
  await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' })
  stage = 'login_dialog'
  await page.getByRole('button', { name: translated('common', 'sessionDebug.importJson') }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: translated('common', 'sessionDebug.importJsonLabel') }).waitFor()
  stage = 'grant_intake'
  intake = await startGrantIntake({ origin })
  console.log(JSON.stringify({ status: 'intake_ready', intakeUrl: intake.url }))
  let grant = await intake.grant
  await intake.close(); intake = null
  await dialog.getByRole('textbox', { name: translated('common', 'sessionDebug.importJsonLabel') }).fill(grant)
  grant = undefined
  stage = 'grant_submission'
  await dialog.getByRole('button', { name: translated('common', 'sessionDebug.signInWithSession') }).click()
  stage = 'login_redirect'
  await page.waitForURL((url) => url.origin === origin && url.pathname !== '/login', { timeout: 90_000 })
  stage = 'team_verification'
  await verifyTeam()
  stage = 'initial_route'
  await page.goto(`${origin}/admin/overview`, { waitUntil: 'domcontentloaded' })
  await verifyTeam()
  stage = 'native_tool_initialization'
  await waitForNativeTools()

  stage = 'route_census'
  const queue = []
  const queued = new Set()
  const addPath = (pathname) => {
    const template = routeTemplateForPath(pathname, allowedTemplates)
    if (!template || !isButtonCensusRouteAllowed(template)) return
    const path = pathname.replace(/\/$/, '') || '/'
    if (queued.has(path)) return
    if (queued.size >= 250) { routeLimitReached = true; return }
    queued.add(path); queue.push({ path, template })
  }
  for (const template of allowedTemplates) if (!template.includes(':') && !template.includes('*')) addPath(template)
  let index = 0
  while (index < queue.length && index < 250) {
    const { path, template } = queue[index++]
    let routeStage = 'navigation'
    try {
      await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      routeStage = 'team_verification'
      await verifyTeam()
      routeStage = 'native_tool_initialization'
      await waitForNativeTools()
      const currentTemplate = routeTemplateForPath(new URL(page.url()).pathname, templates)
      if (!isButtonCensusRouteAllowed(currentTemplate)) {
        state.failures.push({ routeTemplate: template, code: 'ROUTE_TEMPLATE_MISMATCH' })
        continue
      }
      // `/admin` and `/settings` are declared entry routes that can redirect to their list/detail home.
      const renderedTemplate = currentTemplate
      routeStage = 'page_inspection'
      await checkViewport(renderedTemplate)
      routeStage = 'menu_inspection'
      await inspectMenus(renderedTemplate)
      routeStage = 'scrolling'
      await scrollPage(renderedTemplate)
      routeStage = 'link_discovery'
      for (const href of discoveredHrefs) {
        try {
          const url = new URL(href)
          if (url.origin !== origin || hasSensitiveQuery(href)) continue
          addPath(url.pathname)
        } catch { /* malformed or non-http links stay outside the census */ }
      }
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[A-Z_]{1,80}$/.test(error.code) ? error.code : 'ROUTE_CENSUS_FAILED'
      recordFailure(template, code, routeStage, error)
      if (routeStage === 'native_tool_initialization') {
        state.nativeInitializationMisses = (state.nativeInitializationMisses || 0) + 1
        state.nativeAvailability = await nativeAvailabilityDiagnostics()
      }
      routeReceipts.set(path, { template, scans: 0, expectedActions: 0, matchedActions: 0, menusOpened: 0,
        status: 'partial', failureStage: routeStage, failureName: errorName(error) })
    }
    await checkpoint()
  }
  state.routeLimitReached = routeLimitReached
  const routes = [...routeReceipts.values()]
  const visitedTemplates = new Set(routes.map(({ template }) => template))
  const unvisitedTemplates = allowedTemplates.filter((template) => !visitedTemplates.has(template))
  for (const template of unvisitedTemplates) state.failures.push({ routeTemplate: template, code: 'DECLARED_ROUTE_UNVISITED' })
  const passed = routes.length > 0 && routes.every(({ status }) => status === 'passed')
    && state.failures.length === 0 && !state.routeLimitReached && state.blockedWrites === 0
    && state.browserErrors === 0 && !(state.routeErrors > 0) && !(state.receiptErrors > 0)
  state.sourceSha = sourceSha
  state.failureStage = null
  state.browserVersion = browser.version()
  state.nativeWebMcp = true
  state.routeTemplatesDeclared = allowedTemplates.length
  state.routeTemplatesExcluded = excludedTemplates.length
  state.excludedTemplates = excludedTemplates
  state.routeTemplatesUnvisited = unvisitedTemplates.length
  state.unvisitedTemplates = unvisitedTemplates
  state.routesVisited = routes.length
  state.actionViewsChecked = routes.reduce((total, item) => total + item.scans, 0)
  await report(passed ? 'complete' : 'partial', { routeCount: routes.length })
  if (!passed) process.exitCode = 1
} catch (error) {
  const code = typeof error?.code === 'string' && /^[A-Z_]{1,80}$/.test(error.code) ? error.code : 'CENSUS_FAILED'
  state.status = 'failed'; state.failureCode = code; state.failureStage = stage
  if (stage === 'native_tool_initialization' || code === 'NATIVE_PAGE_TOOL_MISSING'
    || code === 'NATIVE_WEBMCP_UNAVAILABLE') {
    state.nativeAvailability = await nativeAvailabilityDiagnostics()
  }
  if (evidenceReady) await checkpoint().catch(() => undefined)
  console.log(JSON.stringify({ status: 'failed', failureCode: code, failureStage: stage,
    blockedWrites: state.blockedWrites, blockedWriteCategories: state.blockedWriteCategories }))
  process.exitCode = 1
} finally {
  await intake?.close().catch(() => undefined)
  await Promise.allSettled([...pendingReceipts])
  await browser?.close().catch(() => undefined)
}
