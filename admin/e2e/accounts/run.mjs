#!/usr/bin/env node
// Accounts, walked in the real admin against the real API and database.
//
//   DATABASE_URL=… NAV_E2E_API_PORT=… NAV_E2E_ADMIN_PORT=… \
//     pnpm --filter @nessie/admin test:e2e:accounts
//
// One account in each store (seed.mjs), then every screen the accounts read
// model feeds, at 1280 and 390 px: each tab of Connected accounts, an account's
// page of every kind with agent grants and account dependencies, both
// scopes of Company connections and a company account's page, and the
// Integrations pages. Each screen is asserted by what a person reads on it,
// and a page error anywhere fails the run. Screenshots land in
// e2e/screenshots/accounts/<viewport>/.
//
// The app boots once per viewport and moves between screens the way a link
// does (a history push the router hears), so each screen is waited for by text
// only it carries — a text two screens share would let a frame catch the one
// before.

import { mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedAccounts } from './seed.mjs'

const SHOTS = resolve(REPO_ROOT, 'e2e', 'screenshots', 'accounts')
const INTEGRATIONS = {
  'cloud-browser': 'Cloud browser',
  'deep-water': 'DeepWater research',
  github: 'GitHub',
  'google-workspace': 'Google Workspace',
  jira: 'Jira',
  linear: 'Linear',
  'local-ai': 'Local AI',
  memory: 'Memory',
  'microsoft-365': 'Microsoft 365',
  slack: 'Slack',
  trello: 'Trello',
}
const PHONE_INTEGRATIONS = ['google-workspace', 'jira', 'deep-water']

const failures = []
const check = (condition, message) => {
  if (condition) console.log(`  ✔ ${message}`)
  else {
    console.log(`  ✖ ${message}`)
    failures.push(message)
  }
}

const heading = (page, text) => page.getByRole('heading', { exact: true, level: 1, name: text })

// Only what a person can see: a row folds its status into the first cell on a
// phone, so the same sentence is in the page twice and one copy is hidden.
const seen = (page, text) => page.locator(`:text("${text}"):visible`)

/** A link's own push: the history entry and the popstate the router listens to. */
const visit = async (page, path, waitFor) => {
  await page.evaluate((next) => {
    window.history.pushState({}, '', next)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  await waitFor.first().waitFor({ timeout: 60_000 })
  // The lists behind a header land a moment after it.
  await page.waitForTimeout(600)
}

const shot = async (page, viewport, name) => {
  const directory = resolve(SHOTS, viewport)
  await mkdir(directory, { recursive: true })
  await page.screenshot({ path: resolve(directory, `${name}.png`) })
}

/**
 * A long account page is shot top and bottom. Its body scrolls inside the
 * frame, and a different element does the scrolling on a phone, so the end is
 * reached by bringing the last section into view rather than by naming a scroller.
 */
const scrollToEnd = (page) => seen(page, 'What stops working if this account goes.').first().scrollIntoViewIfNeeded()

const has = async (page, text) => (await seen(page, text).count()) > 0

const walkSettings = async (page, viewport, accounts) => {
  await visit(page, '/settings/accounts', seen(page, accounts.labels.personal))
  check(await has(page, accounts.labels.personal), `${viewport}: Mail and calendar lists the other provider’s mailbox`)
  const googleSettings = page.getByRole('link', { name: 'Manage Google services' })
  await googleSettings.click()
  await seen(page, accounts.labels.google).first().waitFor()
  check(new URL(page.url()).pathname.endsWith('/settings/google'), `${viewport}: connected accounts links to the owner's Google accounts`)
  await visit(page, '/settings/accounts', seen(page, accounts.labels.personal))
  await shot(page, viewport, '01-connected-accounts-mail')
  const tabs = [
    ['chat', seen(page, 'Stopped: sign in to Slack again.'), '02-chat'],
    ['tickets', seen(page, accounts.labels.jira), '03-tickets'],
    ['browsers', seen(page, 'View your connected browsers, cloud browser pricing and saved website sign-ins.'), '04-browsers'],
    ['ai', seen(page, accounts.labels.plan), '05-ai-plans'],
    ['apps', seen(page, 'Browse apps'), '06-apps'],
  ]
  for (const [tab, waitFor, name] of tabs) {
    await visit(page, `/settings/accounts?tab=${tab}`, waitFor)
    await shot(page, viewport, name)
  }
  check(true, `${viewport}: every Connected accounts tab lists its own accounts`)

  await visit(page, `/settings/accounts/comms:${accounts.ids.google}`, heading(page, accounts.labels.google))
  await page.getByRole('heading', { exact: true, name: 'Permissions' }).waitFor()
  check(!await has(page, 'Calendar assistance'), `${viewport}: a read-only Gmail grant has no standing calendar assistance`)
  check(
    (await page.getByRole('heading', { exact: true, name: 'Permissions' }).count()) === 1,
    `${viewport}: its Permissions are headed once`,
  )
  await shot(page, viewport, '07-google-account')
  await scrollToEnd(page)
  await shot(page, viewport, '07b-google-account-end')

  await visit(page, `/settings/accounts/mailbox:${accounts.ids.personal}`, heading(page, accounts.labels.personal))
  await seen(page, 'Mailbox tools').first().waitFor({ timeout: 60_000 })
  check(await has(page, 'Used in'), `${viewport}: an account says what depends on it`)
  await shot(page, viewport, '08-mailbox-account')
  check(await page.getByTestId('check-access').count() === 0, `${viewport}: a local account owner cannot open the system administrator's access diagnostic`)

  await visit(page, `/settings/accounts/ai-plan:${accounts.ids.plan}`, heading(page, accounts.labels.plan))
  check(await has(page, 'Out of quota'), `${viewport}: an AI plan out of quota says so`)
  await shot(page, viewport, '10-ai-plan-account')
}

const walkCompany = async (page, viewport, accounts) => {
  await visit(page, '/admin/connections', seen(page, accounts.labels.shared))
  check(await has(page, accounts.labels.shared), `${viewport}: the selected team’s shared mailbox is listed`)
  check(!await has(page, 'The company’s cloud browser account'),
    `${viewport}: instance browser credentials stay out of the team’s account list`)
  check(await page.getByRole('combobox', { name: /Scope|Whose/ }).count() === 0, `${viewport}: nothing chooses whose connections to show`)
  await shot(page, viewport, '11-company-connections')
  await visit(page, `/admin/connections/mailbox:${accounts.ids.shared}`, heading(page, accounts.labels.shared))
  await seen(page, accounts.agent.name).first().waitFor({ timeout: 60_000 })
  check(await has(page, 'Needs attention'), `${viewport}: a shared mailbox that stopped says so`)
  await shot(page, viewport, '13-company-account')
}

const walkIntegrations = async (page, viewport, accounts) => {
  const slugs = viewport === 'phone' ? PHONE_INTEGRATIONS : Object.keys(INTEGRATIONS)
  for (const slug of slugs) {
    await visit(page, `/admin/apps/integrations/${slug}`, heading(page, INTEGRATIONS[slug]))
    check(
      await has(page, 'For a project or channel') && await has(page, 'For the company'),
      `${viewport}: ${slug} says every way it connects`,
    )
    await shot(page, viewport, `14-integration-${slug}`)
  }
  await visit(page, '/admin/apps/integrations/google-workspace', heading(page, 'Google Workspace'))
  await page.getByRole('link', { exact: true, name: 'Manage Google services' }).click()
  await heading(page, 'Google').waitFor()
  await seen(page, accounts.labels.google).first().waitFor()
  check(true, `${viewport}: the integration opens the owner's Google account settings`)
}

const walk = async (browser, seed, accounts, viewport) => {
  const context = await openViewportContext(browser, { name: viewport, token: seed.token })
  const { errors, page } = await context.newPage()
  try {
    console.log(`\n${viewport}`)
    await page.goto(`${ADMIN_URL}/settings/accounts`, { waitUntil: 'domcontentloaded' })
    await seen(page, accounts.labels.personal).first().waitFor({ timeout: 120_000 })
    const capability = await call('/api/v1/identity/accounts/access-check-capability', { token: seed.token })
    check(capability.allowed === false, `${viewport}: the server denies system administrator diagnostics to the local fixture user`)
    await walkSettings(page, viewport, accounts)
    await walkCompany(page, viewport, accounts)
    await walkIntegrations(page, viewport, accounts)
    check(errors.length === 0, `${viewport}: no page errors${errors.length ? ` (${errors.join(' | ')})` : ''}`)
  } finally {
    await context.close()
  }
}

const run = async () => {
  await rm(SHOTS, { force: true, recursive: true })
  const api = await startApi()
  const admin = await startAdmin()
  const browser = await launchBrowser()
  let accounts = null
  try {
    const seed = await seedTeam(api)
    accounts = await seedAccounts(seed)
    await walk(browser, seed, accounts, 'desktop')
    await walk(browser, seed, accounts, 'phone')
  } finally {
    await browser.close()
    await accounts?.cleanup()
    await stopProcess(admin)
    await stopProcess(api)
  }
  if (failures.length > 0) {
    console.error(`\n${failures.length} accounts check(s) failed.`)
    process.exit(1)
  }
  console.log(`\nAll accounts checks passed. Screenshots in ${SHOTS}`)
}

await run()
