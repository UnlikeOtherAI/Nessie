// `GET /api/shell/boot` is `/api/auth/me` and five member endpoints answered together
// (api/src/routes/shell-boot.ts). The shell reads nothing else to start, so a fixture that
// answers the members one by one would leave it on a blank page.
//
// This gives such a fixture the same composition the server builds, from the fixture's own
// answers: its account, its organisation and role, its themes and its billing state still
// decide what the shell shows. A member the fixture does not answer takes the value
// `shellBootFixture` gives it; a member it refuses is refused in boot too, and a held
// billing answer refuses the three members the server refuses with it.
//
// It never replaces an answer. A fixture or a real API that answers boot (its data, an
// auth/admission/rate-limit refusal, or a fault in the API's error envelope) is passed through
// untouched, so a suite that measures boot still measures the real one.
//
// Boot is validated by the client, which the reads it replaced were not. A composed member that
// does not match its wire schema takes `shellBootFixture`'s value, as a member the fixture never
// answered does; an account that does not match is reported here and fails the start, so the
// suite says what is wrong with its fixture instead of waiting on a blank page.
import { shellBootFixture } from '../shell-boot-fixture.mjs'

// A fixture run against workspace sources has no built schemas package: compose without the check.
let ShellBootSchema = null
try { ({ ShellBootSchema } = await import('@nessie/schemas')) } catch { /* Sources only. */ }

const problemsOf = (boot) => {
  const parsed = ShellBootSchema?.safeParse(boot)
  if (!parsed || parsed.success) return []
  return parsed.error.issues.map(issue => ({ member: String(issue.path[0] ?? ''),
    message: `${issue.path.join('.')}: ${issue.message}` }))
}

const HELD = {
  status: 402, code: 'BILLING_ACCESS_REQUIRED',
  message: 'Nessie is paused for this organisation. Ask an organisation admin to restore access.',
}

/** Runs in the page, before any script of the document. */
const compose = (held, defaults) => {
  if (window.__shellBootComposer) return
  window.__shellBootComposer = true
  const native = window.fetch.bind(window)
  const body = async (response) => { try { return await response.clone().json() } catch { return null } }
  const json = (status, value) => new Response(JSON.stringify(value),
    { headers: { 'content-type': 'application/json' }, status })

  window.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href, window.location.href)
    if (url.pathname !== '/api/shell/boot') return native(input, init)

    let own = null
    try { own = await native(input, init) } catch { /* Unreachable or aborted: nobody answers boot. */ }
    if (own) {
      const answer = await body(own)
      if (own.ok && answer?.data?.me) return own
      if ([401, 402, 403, 429].includes(own.status)) return own
      if (own.status >= 500 && answer?.error?.code) return own
    }

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    // `window.fetch` and not `native`: a fixture that replaced fetch inside the page answers here.
    const read = async (path) => {
      try {
        const response = await window.fetch(`${url.origin}${path}`, { credentials: 'include', headers })
        const answer = await body(response)
        if (response.ok && answer && 'data' in answer) return { data: answer.data }
        if (answer?.error?.code) return { refusal: { ...answer.error, status: response.status } }
      } catch { /* Unanswered. */ }
      return {}
    }

    const me = await read('/api/auth/me')
    if (me.refusal) {
      const { status, ...error } = me.refusal
      return json(status, { error })
    }
    if (!me.data || 'bootstrapMode' in me.data) {
      return own ?? json(500, { error: { code: 'INTERNAL_ERROR',
        message: 'This fixture answers neither /api/shell/boot nor /api/auth/me' } })
    }

    const tenant = new URLSearchParams({ host: url.searchParams.get('host') ?? window.location.hostname })
    if (url.searchParams.get('team')) tenant.set('team', url.searchParams.get('team'))
    const paths = {
      organization: '/api/organizations/current', themes: '/api/themes', billingAccess: '/api/billing/access',
      tenantTeam: `/api/hosts/team?${tenant}`, siteAgentPilot: '/api/site-agent/pilot',
    }
    const answered = {}
    const refusals = {}
    // As the shell did before boot: `localhost`, a bare IP and a single label are never a tenant host.
    const host = tenant.get('host')
    const couldBeTenantHost = host !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(host) && !host.startsWith('[')
      && host.split('.').filter(Boolean).length >= 2
    await Promise.all(Object.entries(paths).map(async ([member, path]) => {
      // The server asks billing only for an account UOA signed in.
      if (member === 'billingAccess' && me.data.auth?.providerType !== 'uoa') { answered[member] = null; return }
      if (member === 'tenantTeam' && !couldBeTenantHost) return
      const outcome = await read(path)
      if ('data' in outcome) answered[member] = outcome.data
      else if (outcome.refusal) refusals[member] = outcome.refusal
    }))

    const boot = defaults(me.data, answered)
    for (const member of Object.keys(refusals)) delete boot[member]
    if (boot.billingAccess?.access?.allowed === false) {
      for (const member of ['themes', 'tenantTeam', 'siteAgentPilot']) { delete boot[member]; refusals[member] = held }
    }
    if (Object.keys(refusals).length > 0) boot.refusals = refusals
    const invalid = await window.__shellBootProblems?.(boot) ?? []
    const account = invalid.filter(problem => problem.member === 'me')
    if (account.length > 0) {
      return json(500, { error: { code: 'INVALID_FIXTURE_SESSION',
        message: account.map(problem => problem.message).join('; ') } })
    }
    const fallback = defaults(me.data, {})
    for (const { member } of invalid) if (member in fallback) boot[member] = fallback[member]
    return json(200, { data: boot })
  }
}

const SCRIPT = `(${compose.toString()})(${JSON.stringify(HELD)}, ${shellBootFixture.toString()})`

/** For a suite that opens its own context instead of going through `launchBrowser`. */
const composed = new WeakSet()
export const composeShellBoot = async (context) => {
  if (composed.has(context)) return
  composed.add(context)
  await context.exposeFunction('__shellBootProblems', (boot) => {
    const problems = problemsOf(boot)
    const account = problems.filter(problem => problem.member === 'me').map(problem => problem.message)
    if (account.length > 0) {
      console.error(`[shell boot] this fixture's /api/auth/me is not a valid session: ${account.join('; ')}`)
    }
    return problems
  })
  await context.addInitScript({ content: SCRIPT })
}

/** Every context this browser opens composes boot for a fixture that does not answer it. */
export const withShellBoot = (browser) => {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (options) => {
    const context = await newContext(options)
    await composeShellBoot(context)
    return context
  }
  // Playwright's own `browser.newPage` opens a context this wrapper would not see.
  browser.newPage = async (options) => {
    const context = await browser.newContext(options)
    const page = await context.newPage()
    page.once('close', () => { void context.close().catch(() => undefined) })
    return page
  }
  return browser
}
