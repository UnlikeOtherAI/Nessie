// The Calendar's planning journey (`pnpm --filter @nessie/admin test:e2e:calendar-plan`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It seeds an installers' team (seed.mjs) and uses the Calendar as its people
// do. At 1280 px the planner works a week: her own days in every view, a
// ticket given its time, a shift answered, a block moved; then the team's
// shifts by person, crew, project, place and vehicle, what the plan warns
// about, drafts published, a shift added from the board, moved by hand and
// copied to later weeks; one shift opened in full, with everything it links
// to; the team's month; crews, places and vehicles kept under Set up; and what
// each control says when the server refuses to save. At 390 px the same
// parts are used on a phone, and an installer who may not plan sees, answers,
// starts and finishes their shifts. The doorways (a project, a ticket, the
// bell, the menu), an assistant's tools (WebMCP), Czech, German and dark are
// checked too. Screenshots go to CALENDAR_PLAN_EVIDENCE_DIR, outside the
// checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalSession, setTeamInterface } from '../family-shell/local-family.mjs'
import { browserKit } from './browser.mjs'
import { doorways } from './doorways.mjs'
import { ownWeek } from './own-week.mjs'
import { phone } from './phone.mjs'
import { refused } from './refused.mjs'
import { cleanup, hire, MONDAY, seed } from './seed.mjs'
import { setUp } from './set-up.mjs'
import { shifts } from './shifts.mjs'
import { team } from './team.mjs'

const evidence = process.env.CALENDAR_PLAN_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set CALENDAR_PLAN_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'CALENDAR_PLAN_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })
const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')

const parts = { ownWeek, shifts, team, setUp, refused, doorways, phone }
// One part alone while working on it; a proof runs them all, in order.
const only = process.env.CALENDAR_PLAN_ONLY?.split(',')
const failed = []
const passed = []
const problems = []
const check = (name) => { passed.push(name); console.log(`  ✓ ${name}`) }

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient()
let session
try {
  session = await prepareLocalSession(api)
  setTeamInterface(session.teamId, 'work')
  const kit = browserKit(browser, evidence, problems)
  const people = await hire(prisma, session)
  for (const [name, part] of Object.entries(parts)) {
    if (only && !only.includes(name)) continue
    // Each part starts from the same week, so one can be run and read alone.
    const world = await seed(prisma, session, people)
    console.log(`calendar-plan: ${name}, the week of ${MONDAY}`)
    try {
      await part({ check, kit, prisma, session, world })
    } catch (error) {
      failed.push(name)
      console.error(`  ✗ ${name}: ${error.stack}`)
      const pages = browser.contexts().flatMap((context) => context.pages())
      for (const [index, page] of pages.entries()) {
        await page.screenshot({ path: resolve(evidence, `failed-${name}-${index}.png`) }).catch(() => {})
      }
    }
    for (const context of browser.contexts()) await context.close().catch(() => {})
  }
} finally {
  if (session && process.env.CALENDAR_PLAN_KEEP !== '1') await cleanup(prisma, session).catch((error) => console.error('cleanup failed', error))
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
assert.deepEqual(problems, [], 'no page failed and no request met a server error')
assert.deepEqual(failed, [], 'every part passed')
console.log(`calendar-plan: ${passed.length} checks passed; screenshots in ${evidence}`)
