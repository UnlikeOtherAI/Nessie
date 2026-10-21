#!/usr/bin/env node
// Take every screenshot the Digiteq document uses, out of the running product.
//
//   DATABASE_URL=… node admin/e2e/digiteq-shots/run.mjs [name …]
//
// It brings up this checkout's API and admin on this worktree's ports, seeds
// the organisation the pictures are of, walks the manifest below and writes
// into `docs/sales/digiteq/screenshots/`. Whole-window shots: the document is
// read by people who have never seen the product, so the navigation around a
// screen is part of what the picture has to say.
//
// A shot waits for the thing it is *about*, never for a duration. A timeout
// long enough today photographs a spinner tomorrow.
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { ADMIN_PORT, API_PORT } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { FREEZE_CSS } from '../marketing-shots/capture.mjs'
import { IDS, seedDigiteqOrganisation, seedTicketComments, touchExecutors } from './fixture.mjs'
import { COMMENTS, seedBoard } from './board.mjs'

const OUT = resolve(REPO_ROOT, 'docs', 'sales', 'digiteq', 'screenshots')
const ADMIN_URL = `http://127.0.0.1:${ADMIN_PORT}`
const API_URL = `http://127.0.0.1:${API_PORT}`

const only = new Set(process.argv.slice(2))

/** Wide enough that a Kanban board shows four columns without scrolling. */
const WIDE = { height: 980, width: 1680 }
const READER = { height: 1100, width: 1680 }

const signIn = async (api) => {
  const bootstrapToken = readBootstrapToken(api)
  const response = await fetch(`${API_URL}/api/auth/${bootstrapToken ? 'bootstrap' : 'dev-login'}`, {
    ...(bootstrapToken
      ? {
        body: JSON.stringify({
          bootstrapToken,
          displayName: 'Jakub Horák',
          email: 'jakub.horak@digiteq.example',
          password: 'digiteq-shots-password',
        }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }
      : {}),
  })
  const body = await response.json()
  const token = body?.data?.token
  if (!token) throw new Error(`sign-in failed (HTTP ${response.status}): ${JSON.stringify(body).slice(0, 300)}`)
  return token
}

/**
 * The manifest. `caption` is the sentence the document prints under the
 * picture, so that changing a claim and changing its evidence stay one edit.
 */
const shots = (scene) => [
  {
    caption: 'The Diagnostic Logger board. Four columns, tickets carrying their type, labels, points and assignee — and the assignee is a person on some cards and an agent on others.',
    name: '01-kanban-board',
    ready: 'text=DL-184',
    route: `/projects/${scene.project.id}/board`,
    viewport: WIDE,
  },
  {
    caption: 'One ticket, opened. The description, the checklist the work is being tracked against, and the comment history — the engineer who measured it and the agents that found and specified it, side by side.',
    name: '02-ticket-detail',
    openCard: 'DL-184',
    ready: 'text=DL-184',
    route: `/projects/${scene.project.id}/board`,
    viewport: READER,
  },
  {
    caption: 'The project channel. A question from an engineer, a finding from the embedded-software agent, a supplier errata the research agent dug out, a decision from the lead, and the specification change that followed — one thread, no meeting.',
    name: '03-project-channel',
    ready: 'text=errata ER-2214',
    route: `/channels/${scene.channels.logger}`,
    viewport: WIDE,
  },
  {
    caption: 'The project\'s documents, inside the project. The interface specification, the bring-up notes, the decision log and the week\'s test report — each one written by the agent whose job it is, and readable by exactly the people the project is readable by.',
    name: '04-project-documents',
    ready: 'ul[aria-label="Items"]',
    route: `/projects/${scene.project.id}/docs`,
    viewport: { height: 720, width: 1680 },
  },
  {
    caption: 'The interface specification itself, revision 12. Every requirement names its source — a standard, a customer requirement, a supplier errata — and what is still open with the supplier is written down as open rather than left out.',
    name: '05-specification-document',
    ready: 'text=DL-REQ-021',
    route: `/documents/${scene.documents.spaceId}/${IDS.specPage}`,
    viewport: READER,
  },
  {
    caption: 'The decision log. What was decided, by whom, why — and the dissent, with the ticket it turned into. An agent wrote this from the design review and the threads; nobody typed it up afterwards.',
    name: '06-decision-log',
    ready: 'text=Signature verification stays in the bootloader',
    route: `/documents/${scene.documents.spaceId}/${IDS.decisionPage}`,
    viewport: READER,
  },
  {
    caption: 'The roster. Agents appear beside people because they are the same kind of record: a name, a job, and a named person answerable for them.',
    name: '07-agents-roster',
    ready: 'text=Requirements & Specification',
    route: '/admin/agents',
    viewport: WIDE,
  },
  {
    caption: 'An agent\'s own mailbox. The supplier wrote to eliska.rybova@… directly; the reply quotes our silicon revision and an open defect, so it is held for a person to read before it leaves the company.',
    name: '08-agent-mailbox',
    ready: 'text=ER-2214',
    route: `/admin/agents/${IDS.eliska}/mailbox`,
    viewport: WIDE,
  },
  {
    caption: 'The machines the work runs on: an engineer\'s Mac, a Windows bench box and the Linux HIL host. A ticket moved into In development becomes a coding session on one of these — inside the building, on hardware the company owns.',
    name: '09-computers',
    ready: 'text=bench-win-02',
    before: () => touchExecutors(databaseUrl()),
    route: '/admin/computers',
    viewport: WIDE,
  },
  {
    caption: 'What one agent is allowed to do, on one screen. Its job, the person answerable for it, the rooms it is in and the tools it holds — edited here, enforced on every call it makes.',
    name: '10-agent-settings',
    ready: 'text=Eliška Rybová',
    route: `/admin/agents/${IDS.eliska}`,
    viewport: WIDE,
  },
  {
    caption: 'The same agent\'s Access tab. Every tool and every source of data it may touch, listed and switchable — and an engineer who does not like what an agent did changes it here, or simply tells the Designer on the right to change it.',
    name: '15-agent-access',
    ready: 'text=Eliška Rybová',
    route: `/admin/agents/${IDS.eliska}?tab=access`,
    viewport: READER,
  },
  {
    caption: 'The audit trail. Every row names the actor — person or agent — what it touched, and whether it was allowed. The denied row is an agent reaching for a document in a project it is not in.',
    name: '11-audit-trail',
    ready: 'a[aria-label^="Open Document publish"]',
    route: '/admin/security?tab=audit',
    viewport: WIDE,
  },
  {
    caption: 'Work that runs with nobody on call: the nightly HIL regression, a sweep of the board every half hour inside working hours, and a re-read of the specification whenever a ticket reaches review.',
    name: '12-automations',
    ready: 'text=Nightly HIL regression',
    route: '/admin/automations?tab=triggers',
    viewport: WIDE,
  },
  {
    caption: 'The HIL bench channel. The test agent reports the week, separates a real failure from two flakes of the test fixture, bisects the real one to a commit, raises the ticket — and puts both options to a person instead of choosing.',
    name: '13-bench-channel',
    ready: 'text=DIAG-0x34-03',
    route: `/channels/${scene.channels.bench}`,
    viewport: WIDE,
  },
  {
    caption: 'The backlog as a list. The same tickets as the board, ordered for planning rather than for flow.',
    name: '14-backlog',
    ready: 'text=DL-191',
    route: `/projects/${scene.project.id}/backlog`,
    viewport: WIDE,
  },
  {
    caption: 'The project\'s own front page: its boards, its documents, its people and the machines it may use, in one place.',
    name: '16-project-overview',
    ready: 'text=Diagnostic Logger',
    route: `/projects/${scene.project.id}`,
    viewport: WIDE,
  },
]

const run = async () => {
  if (!databaseUrl()) throw new Error('DATABASE_URL is required — these pictures are of a real, seeded instance')
  await mkdir(OUT, { recursive: true })

  const api = await startApi({ reuseExisting: false })
  let admin = null
  let browser = null
  const taken = []
  const failed = []
  try {
    admin = await startAdmin({ reuseExisting: false })
    const token = await signIn(api)
    const me = await (await fetch(`${API_URL}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })).json()
    const ownerUserId = me.data.user.id

    let scene
    if (process.env.SHOTS_SKIP_SEED === '1') {
      console.log('  seed skipped — capturing the database as it stands')
      const projects = await (await fetch(`${API_URL}/api/projects`, { headers: { authorization: `Bearer ${token}` } })).json()
      scene = { channels: { bench: IDS.benchChannel, logger: IDS.loggerChannel }, project: projects.data[0] }
    } else {
      const seeded = await seedDigiteqOrganisation(databaseUrl(), ownerUserId)
      const board = await seedBoard({
        agents: [
          { id: IDS.eliska, key: 'eliska' },
          { id: IDS.radek, key: 'radek' },
          { id: IDS.nina, key: 'nina' },
          { id: IDS.oskar, key: 'oskar' },
        ],
        people: seeded.people,
        token,
      })
      if (board.subjectTaskId) {
        await seedTicketComments(databaseUrl(), board.subjectTaskId, COMMENTS[
          'DL-184 — Re-arm the GMSL2 lock interrupt after every re-training write'
        ])
      }
      scene = { ...seeded, ...board }
    }

    browser = await launchBrowser()
    const manifest = shots(scene)
    for (const shot of manifest) {
      if (only.size > 0 && !only.has(shot.name)) continue
      const context = await browser.newContext({ deviceScaleFactor: 2, viewport: shot.viewport })
      await context.addInitScript(([key, value]) => { window.localStorage.setItem(key, value) }, ['nessie.admin.token', token])
      const page = await context.newPage()
      page.setDefaultTimeout(45_000)
      const path = resolve(OUT, `${shot.name}.png`)
      try {
        if (shot.before) await shot.before()
        await page.goto(`${ADMIN_URL}${shot.route}`, { waitUntil: 'domcontentloaded' })
        await page.locator(shot.ready).first().waitFor({ state: 'visible' })
        if (shot.openCard) {
          await page.getByText(shot.openCard, { exact: false }).first().click()
          await page.waitForTimeout(1_800)
        }
        await page.addStyleTag({ content: FREEZE_CSS })
        await page.waitForTimeout(600)
        await page.screenshot({ path })
        taken.push(shot)
        console.log(`  ok   ${shot.name}`)
      } catch (error) {
        failed.push({ name: shot.name, reason: error instanceof Error ? error.message : String(error) })
        console.log(`  FAIL ${shot.name}  ${error instanceof Error ? error.message.split('\n')[0] : error}`)
      } finally {
        await context.close()
      }
    }

    await writeFile(
      resolve(OUT, 'captions.json'),
      `${JSON.stringify(
        Object.fromEntries(taken.map((shot) => [shot.name, shot.caption])),
        null,
        2,
      )}\n`,
    )
  } finally {
    await browser?.close().catch(() => {})
    if (process.env.SHOTS_KEEP_SERVERS !== '1') {
      await stopProcess(admin)
      await stopProcess(api)
    }
  }

  console.log(`\n${taken.length} captured into docs/sales/digiteq/screenshots`)
  if (failed.length > 0) {
    console.log(`${failed.length} failed:`)
    for (const entry of failed) console.log(`  ${entry.name}: ${entry.reason.split('\n')[0]}`)
    process.exitCode = 1
  }
}

await run()
