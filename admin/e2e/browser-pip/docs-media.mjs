import { spawnSync } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The screenshots nessie.works publishes for the browser guide and article
 * (skills/product-docs/SKILL.md §5): the real miniature and pop-out window
 * from this suite's fixture, showing the same made-up airline as the demo
 * video. Written as WebP straight into `web/public/media/browsers/`.
 *
 *   node e2e/browser-pip/docs-media.mjs
 */
const media = resolve(REPO_ROOT, 'web', 'public', 'media', 'browsers')
const raw = resolve(REPO_ROOT, '.artifacts', 'browser-pip-media')
await rm(raw, { force: true, recursive: true })
await mkdir(raw, { recursive: true })
await mkdir(media, { recursive: true })

const server = await startAdmin({ reuseExisting: true })
const browser = await launchBrowser()
const site = `${ADMIN_URL}/e2e/browser-pip/video/demo-site/`
const fixture = (query) => `${ADMIN_URL}/e2e/browser-pip/index.html?${query}`

const webp = (name) => {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', join(raw, `${name}.png`),
    '-c:v', 'libwebp', '-quality', '84', join(media, `${name}.webp`)], { stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`ffmpeg could not write ${name}.webp`)
}

try {
  // The agent's pages, as the frames the product would stream.
  const agent = await browser.newPage({ viewport: { height: 800, width: 1280 } })
  const frame = async () => `data:image/jpeg;base64,${(await agent.screenshot({ quality: 88, type: 'jpeg' })).toString('base64')}`
  await agent.goto(`${site}index.html`, { timeout: 180_000 })
  await agent.fill('#from', 'Prague (PRG)')
  await agent.fill('#to', 'Lisbon (LIS)')
  await agent.fill('#date', 'Fri 14 Nov')
  await agent.click('#go')
  await agent.evaluate(() => window.__agentMove(1080, 300))
  await agent.waitForTimeout(900)
  const results = await frame()
  await agent.click('#f1 button')
  await agent.fill('#name', 'Lucy Novak')
  await agent.fill('#email', 'lucy@northwind.example')
  await agent.click('#seat-12A')
  await agent.evaluate(() => window.__agentHide(true))
  await agent.waitForTimeout(700)
  const details = await frame()
  await agent.goto(`${site}policy.html`)
  await agent.evaluate(() => window.__agentMove(600, 330))
  await agent.waitForTimeout(700)
  const policy = await frame()
  const tabsWith = (first) => [
    { id: 'tab-flights', picture: first, title: 'Skyline Air — Book a flight', url: 'https://skyline-air.example/flights/prague-lisbon' },
    { id: 'tab-docs', picture: policy, title: 'Travel policy · Northwind intranet', url: 'https://intranet.northwind.example/travel-policy' },
  ]

  const shoot = async ({ clip, name, query, setup, viewport = { height: 800, width: 1280 }, picture = results }) => {
    const page = await browser.newPage({ deviceScaleFactor: 2, viewport })
    await page.goto(fixture(query), { timeout: 180_000 })
    await page.evaluate((tabs) => { window.__browserPip.tabs = tabs }, tabsWith(picture))
    await page.waitForTimeout(1_400)
    await setup?.(page)
    await page.screenshot({ clip: typeof clip === 'function' ? await clip(page) : clip, path: join(raw, `${name}.png`) })
    await page.close()
    webp(name)
  }

  // The miniature in the conversation's corner, and its lights unfolded.
  await shoot({ clip: { height: 800, width: 1040, x: 240, y: 0 }, name: 'corner', query: 'controller=agent' })
  await shoot({
    clip: async (page) => {
      const box = await page.locator('.browser-pip').boundingBox()
      return { height: box.height + 32, width: box.width + 32, x: box.x - 16, y: box.y - 16 }
    },
    name: 'lights',
    query: 'controller=agent',
    setup: async (page) => {
      await page.getByRole('button', { name: 'Preview window controls' }).hover()
      await page.waitForTimeout(600)
    },
  })
  // The pop-out window at three sizes, and with the person at the controls.
  await shoot({ clip: { height: 720, width: 1280, x: 0, y: 0 }, name: 'sizes', query: 'view=gallery&controller=agent', viewport: { height: 720, width: 1280 } })
  await shoot({
    clip: { height: 540, width: 860, x: 32, y: 32 },
    name: 'take-control',
    picture: details,
    query: 'view=float&w=860&h=540&frame=desktop&platform=macos&controller=agent',
    setup: async (page) => {
      await page.getByRole('button', { name: 'Take control' }).first().click()
      await page.getByText('You have control').first().waitFor()
      await page.waitForTimeout(900)
    },
    viewport: { height: 620, width: 940 },
  })
  console.log(`Wrote the browser guide's screenshots to ${media}`)
} finally {
  await browser.close()
  await stopProcess(server)
}
