// Capture the marketing screenshots from the running product.
//
//   DATABASE_URL=… pnpm --filter @nessie/admin shots
//
// It brings up this checkout's API and admin, seeds the organisation the
// pictures are of, walks `manifest.mjs`, and writes into `MARKETING_SHOTS_DIR`
// (default `~/.nessie/testing/marketing-shots`). Screenshots never enter the
// repository; the site no longer shows these since the 3D desktop left it.
// The point of automating it is that the website's pictures stop being a
// thing someone cropped by hand eighteen months ago: a
// UI change that breaks a shot breaks this run, loudly, with the selector that
// no longer matches.
//
// Every element shot is checked by reading its pixels afterwards (alpha.mjs),
// because the transparency is the deliverable and a rendered thumbnail cannot
// show it.
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { assertRounded } from './alpha.mjs'
import { FREEZE_CSS, captureElement, captureWindow } from './capture.mjs'
import { seedMarketingOrganisation } from './fixture.mjs'
import { THEMES, shots } from './manifest.mjs'

const OUT = process.env.MARKETING_SHOTS_DIR || resolve(homedir(), '.nessie', 'testing', 'marketing-shots')
const ADMIN_URL = 'http://127.0.0.1:5455'
const API_URL = 'http://127.0.0.1:5454'

/** Only these are captured, when names are passed on the command line. */
const only = new Set(process.argv.slice(2))

/**
 * Set the palette the way a person does — as their own saved preference,
 * through the route the settings screen calls — rather than by pushing
 * `data-theme` onto the document from outside. A theme that only exists
 * because the screenshot script forced it is not a theme anyone will see.
 */
const chooseTheme = async (token, theme) => {
  const response = await fetch(`${API_URL}/api/auth/me/preferences`, {
    body: JSON.stringify({ theme }),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    method: 'PATCH',
  })
  if (!response.ok) throw new Error(`could not select the ${theme} theme (HTTP ${response.status})`)
}

const signIn = async (api) => {
  const bootstrapToken = readBootstrapToken(api)
  const response = await fetch(`${API_URL}/api/auth/${bootstrapToken ? 'bootstrap' : 'dev-login'}`, {
    ...(bootstrapToken
      ? {
        body: JSON.stringify({
          bootstrapToken,
          displayName: 'Ondrej Rafaj',
          email: 'ondrej@nessie.works',
          password: 'marketing-shots-password',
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

const run = async () => {
  if (!databaseUrl()) throw new Error('DATABASE_URL is required — these shots are taken of a real, seeded instance')
  await mkdir(OUT, { recursive: true })

  const api = await startApi({ reuseExisting: false })
  let admin = null
  let browser = null
  const taken = []
  const failed = []
  try {
    admin = await startAdmin({ reuseExisting: false })
    const token = await signIn(api)
    // A database restored from `snapshot.sql` already holds the scenes, and
    // re-deriving them would quietly bring them up to today's schema — which
    // is the opposite of what a snapshot is for. `SHOTS_SKIP_SEED=1` takes the
    // database exactly as it is.
    if (process.env.SHOTS_SKIP_SEED === '1') {
      console.log('  seed skipped — capturing the database as restored')
    } else {
      const me = await (await fetch(`${API_URL}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })).json()
      await seedMarketingOrganisation(databaseUrl(), me.data.user.id)
    }

    browser = await launchBrowser()
    for (const shot of shots) {
      if (only.size > 0 && !only.has(shot.name)) continue
      const context = await browser.newContext({
        // Retina: the site serves these at up to ~1100 CSS pixels wide.
        deviceScaleFactor: 2,
        viewport: shot.viewport,
      })
      await context.addInitScript(([key, value]) => { window.localStorage.setItem(key, value) }, ['nessie.admin.token', token])
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      const path = resolve(OUT, `${shot.name}.png`)
      const theme = shot.theme ?? THEMES.blue
      try {
        await chooseTheme(token, theme)
        await page.goto(`${ADMIN_URL}${shot.route()}`, { waitUntil: 'domcontentloaded' })
        // Waiting for the subject of the picture, never for a duration: a
        // timeout that is long enough today photographs a spinner tomorrow.
        await page.locator(shot.ready).first().waitFor({ state: 'visible' })
        // A palette that did not arrive is the one failure a screenshot cannot
        // show you afterwards — every shot would simply be the wrong colour and
        // still look plausible. Assert on the attribute the stylesheet keys on.
        const applied = await page.evaluate(() => document.documentElement.dataset.theme ?? null)
        if (applied !== theme) {
          throw new Error(`the page is rendering the "${applied}" palette, not "${theme}"`)
        }
        if (shot.open) {
          // Not an exact match: a list card truncates its own title, so the
          // visible text is rarely the whole string the manifest names.
          await page.getByText(shot.open, { exact: false }).first().click()
          await page.waitForTimeout(1_200)
        }
        await page.addStyleTag({ content: FREEZE_CSS })
        await page.waitForTimeout(400)
        if (shot.kind === 'window') {
          await captureWindow(page, { hide: shot.hide, path })
        } else {
          const pad = shot.pad ?? 48
          await captureElement(page, {
            hide: shot.hide,
            inset: shot.inset ?? 0,
            pad,
            path,
            radius: shot.radius ?? 20,
            selector: shot.selector,
          })
          assertRounded(path, { pad })
        }
        taken.push(shot.name)
        console.log(`  ok   ${shot.name}  ${shot.claim}`)
      } catch (error) {
        failed.push({ name: shot.name, reason: error instanceof Error ? error.message : String(error) })
        console.log(`  FAIL ${shot.name}  ${error instanceof Error ? error.message.split('\n')[0] : error}`)
      } finally {
        await context.close()
      }
    }

    // A written record of what each file is for, beside the files themselves:
    // the next person to change a claim can see which picture goes with it.
    await writeFile(
      resolve(OUT, 'README.md'),
      [
        '# Screenshots',
        '',
        'Generated — do not edit by hand. Re-take them with:',
        '',
        '```bash',
        'DATABASE_URL=… pnpm --filter @nessie/admin shots',
        '```',
        '',
        'The organisation in these pictures is a fixture (`admin/e2e/marketing-shots/fixture.mjs`).',
        'The people and the company are invented; the product is not.',
        '',
        '| File | Slot | The claim it backs |',
        '|---|---|---|',
        ...shots.map((shot) => `| \`${shot.name}.png\` | ${shot.kind} | ${shot.claim} |`),
        '',
      ].join('\n'),
    )
  } finally {
    await browser?.close().catch(() => {})
    await stopProcess(admin)
    await stopProcess(api)
  }

  console.log(`\n${taken.length}/${shots.length} captured into ${OUT}`)
  if (failed.length > 0) {
    console.log(`${failed.length} failed:`)
    for (const entry of failed) console.log(`  ${entry.name}: ${entry.reason.split('\n')[0]}`)
    process.exitCode = 1
  }
}

await run()
