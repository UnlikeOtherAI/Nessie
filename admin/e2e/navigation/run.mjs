#!/usr/bin/env node
// The navigation transition suite (docs/navigation/overview.md â†’ "Verification";
// Â§4.19 of docs/done/2026-09-01-navigation-motion-system.md).
//
//   pnpm --filter @nessie/admin test:e2e:navigation
//
// It brings up the real API (5454) and the real admin (5455) against
// DATABASE_URL, seeds one organisation with a project and two channels,
// drives Chromium at three viewports, and for each transition freezes the
// real animation through `document.getAnimations()` at 0 %, 50 % and 100 %,
// asserts positions and scrollLeft numerically, and saves the frames under
// e2e/screenshots/navigation/<case>/.
//
// Missing prerequisites or empty selection exit 2 (BLOCKED), never a successful run.
import { mkdir, rm } from 'node:fs/promises'
import { navigationPrerequisite } from '../../../scripts/navigation-prerequisites.mjs'
import { CASES } from './cases/index.mjs'
import { CaseFailure } from './lib/expect.mjs'
import { SCREENSHOT_ROOT, databaseUrl, keepServers } from './lib/config.mjs'
import { launchBrowser, openViewportContext } from './lib/browser.mjs'
import { seedTeam } from './lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from './lib/servers.mjs'

const parseArgs = (argv) => {
  const options = { cases: null, viewports: null }
  for (const argument of argv) {
    const [flag, value] = argument.split('=')
    if (flag === '--case' && value) options.cases = value.split(',')
    if (flag === '--viewport' && value) options.viewports = value.split(',')
  }
  return options
}

const blocked = (reason) => {
  console.log(`navigation e2e: SKIPPED â€” ${reason}`)
  process.exit(2)
}

const printCase = (name, result) => {
  const passed = result.checks?.filter((check) => check.passed).length ?? 0
  const total = result.checks?.length ?? 0
  console.log(`  âœ“ ${name} â€” ${passed}/${total} checks, ${result.frames.length} frame(s)`)
}

const printFailure = (name, error) => {
  console.log(`  âœ— ${name} â€” ${error.message}`)
  for (const failure of error.failures ?? []) {
    console.log(`      ${failure.label}: ${failure.detail}`)
  }
  if (!(error instanceof CaseFailure)) console.log(error.stack ?? '')
}

const main = async () => {
  const options = parseArgs(process.argv.slice(2))
  const database = databaseUrl()
  const prerequisite = await navigationPrerequisite(database)
  if (prerequisite.status === 'blocked') blocked(prerequisite.reason)

  const selected = CASES.filter((entry) => (
    (!options.cases || options.cases.includes(entry.name))
    && (!options.viewports || options.viewports.includes(entry.viewport))
  ))
  if (selected.length === 0) blocked('no case matched the --case/--viewport filters')

  await rm(SCREENSHOT_ROOT, { force: true, recursive: true })
  await mkdir(SCREENSHOT_ROOT, { recursive: true })

  let api = null
  let admin = null
  let browser = null
  const failures = []

  try {
    api = await startApi()
    admin = await startAdmin()
    const seed = await seedTeam(api)
    console.log(
      `navigation e2e: signed in via ${seed.origin}; `
      + `project "${seed.project.name}", channels ${seed.channels.map((c) => c.slug).join(', ')}`,
    )

    browser = await launchBrowser()
    const contexts = new Map()
    for (const entry of selected) {
      let isolatedShell = null
      if (entry.isolatedSession) {
        const token = await entry.isolatedSession(seed)
        isolatedShell = await openViewportContext(browser, { name: entry.viewport, token })
      } else if (!contexts.has(entry.viewport)) {
        contexts.set(
          entry.viewport,
          await openViewportContext(browser, { name: entry.viewport, token: seed.token }),
        )
      }
      const shell = isolatedShell ?? contexts.get(entry.viewport)
      const target = await shell.newPage()
      try {
        const result = await entry.run({ page: target.page, seed, viewport: shell.viewport })
        printCase(entry.name, result)
      } catch (error) {
        failures.push(entry.name)
        printFailure(entry.name, error)
      }
      if (target.errors.length > 0) {
        console.log(`      page errors: ${target.errors.slice(0, 3).join(' | ')}`)
      }
      await target.close()
      if (isolatedShell) await isolatedShell.close()
    }
    for (const shell of contexts.values()) await shell.close()
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (!keepServers()) {
      await stopProcess(admin)
      await stopProcess(api)
    }
  }

  console.log(`navigation e2e: frames in ${SCREENSHOT_ROOT}`)
  if (failures.length > 0) {
    console.error(`navigation e2e: FAILED â€” ${failures.join(', ')}`)
    process.exit(1)
  }
  console.log(`navigation e2e: ${selected.length} case(s) passed`)
}

await main()
