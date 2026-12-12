import { spawnSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../../navigation/lib/servers.mjs'

/**
 * Records the browser demo video for nessie.works (skills/product-docs/SKILL.md §6).
 *
 * Two headless pages. The *agent's browser* is a real page on a made-up
 * airline (`demo-site/`), driven by this script with a visible cursor; its
 * frames stream into the *scene* (`index.html`), where the product's own
 * miniature and pop-out window show them at the product's cadence. A second
 * pointer plays the person: it pops the browser out, resizes the window, takes
 * control, picks a seat on the real page and hands back. The scene is captured
 * with Chromium's screencast at twice the pixel density and encoded with
 * ffmpeg. Everything the agent does is scripted; say so wherever the video is
 * published.
 *
 *   pnpm --filter @nessie/admin video:browser-pip
 *   BROWSER_PIP_VIDEO_DIR=<folder> to keep the output outside the checkout.
 */
const out = resolve(process.env.BROWSER_PIP_VIDEO_DIR || resolve(REPO_ROOT, '.artifacts', 'browser-pip-video'))
const framesDir = join(out, 'frames')
await rm(framesDir, { force: true, recursive: true })
await mkdir(framesDir, { recursive: true })

const server = await startAdmin({ reuseExisting: true })
const browser = await launchBrowser()
const wait = (ms) => new Promise((done) => setTimeout(done, ms))

// The agent's browser.
const site = `${ADMIN_URL}/e2e/browser-pip/video/demo-site/`
const agentContext = await browser.newContext({ viewport: { height: 800, width: 1280 } })
const booking = await agentContext.newPage()
await booking.goto(`${site}index.html`, { timeout: 180_000 })

// The stage.
const sceneContext = await browser.newContext({ deviceScaleFactor: 2, viewport: { height: 800, width: 1280 } })
const scene = await sceneContext.newPage()
await scene.goto(`${ADMIN_URL}/e2e/browser-pip/video/index.html`, { timeout: 180_000 })
await scene.locator('[data-ready="true"]').waitFor({ timeout: 120_000 })
await scene.mouse.move(1180, 770)

// Stream whichever tab is in front into the scene, with every tab listed. The
// pages are served locally; the browser shows the addresses they stand for.
const shownAddress = (page) => page.url().includes('policy.html')
  ? 'https://intranet.northwind.example/travel-policy'
  : 'https://skyline-air.example/flights/prague-lisbon'
const tabs = () => Promise.all(agentContext.pages().map(async (page, index) => ({
  id: `tab-${index}`, title: await page.title(), url: shownAddress(page),
})))
let streaming = null
const streamFrom = async (page) => {
  await streaming?.stop()
  const cdp = await agentContext.newCDPSession(page)
  let latest = null
  let sending = false
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    latest = data
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined)
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', maxHeight: 800, maxWidth: 1280, quality: 82 })
  const timer = setInterval(async () => {
    if (!latest || sending) return
    sending = true
    const data = latest
    latest = null
    const frame = { imageDataUrl: `data:image/jpeg;base64,${data}`, pageUrl: shownAddress(page), tabs: await tabs() }
    await scene.evaluate((value) => window.__scenePush(value), frame).catch(() => undefined)
    sending = false
  }, 120)
  streaming = {
    stop: async () => {
      clearInterval(timer)
      await cdp.send('Page.stopScreencast').catch(() => undefined)
      await cdp.detach().catch(() => undefined)
    },
  }
}

// The person's gestures in the pop-out reach the real page, as the canvas carries them.
let front = booking
const replay = setInterval(async () => {
  const inputs = await scene.evaluate(() => window.__sceneInputs.splice(0)).catch(() => [])
  for (const message of inputs) {
    const input = message?.input
    if (input?.type === 'click') await front.mouse.click(input.x, input.y)
    else if (input?.type === 'text') await front.keyboard.insertText(input.text)
    else if (input?.type === 'scroll') await front.mouse.wheel(input.deltaX, input.deltaY)
  }
}, 100)

// The agent acts with a visible cursor that travels before it clicks.
const agentPoint = async (page, selector) => {
  const box = await page.locator(selector).first().boundingBox()
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.evaluate(({ x, y }) => window.__agentMove(x, y), point)
  await wait(620)
  return point
}
const agentClick = async (page, selector) => {
  const { x, y } = await agentPoint(page, selector)
  await page.mouse.click(x, y)
  await wait(350)
}
const agentType = async (page, selector, text) => {
  await agentClick(page, selector)
  await page.keyboard.type(text, { delay: 55 })
  await wait(300)
}

// The person's pointer glides, as a hand on a trackpad does.
const personTo = async (x, y, steps = 28) => {
  await scene.mouse.move(x, y, { steps })
  await wait(180)
}
const personClick = async (locator) => {
  const box = await locator.boundingBox()
  await personTo(box.x + box.width / 2, box.y + box.height / 2)
  await scene.mouse.down()
  await wait(90)
  await scene.mouse.up()
  await wait(250)
}
const say = (who, text) => scene.evaluate((message) => window.__sceneSay(message), { text, who })
const working = (on) => scene.evaluate((value) => window.__sceneWorking(value), on)
const windowAt = (geometry) => scene.evaluate((value) => window.__sceneWindow(value), geometry)

// Capture the stage.
const sceneCdp = await sceneContext.newCDPSession(scene)
const frames = []
let writes = Promise.resolve()
sceneCdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
  const file = `f${String(frames.length).padStart(5, '0')}.jpg`
  frames.push({ file, time: metadata.timestamp })
  writes = writes.then(() => writeFile(join(framesDir, file), Buffer.from(data, 'base64')))
  void sceneCdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined)
})
await sceneCdp.send('Page.startScreencast', { everyNthFrame: 1, format: 'jpeg', maxHeight: 1600, maxWidth: 2560, quality: 92 })

try {
  await wait(700)
  await say('user', 'Book me the cheapest direct flight to Lisbon on Friday morning. Follow our travel policy.')
  await wait(1100)
  await say('agent', 'On it. I’ll search Skyline Air and check the travel policy before I book.')
  await working(true)
  await streamFrom(booking)
  await scene.evaluate(() => window.__sceneBrowser(true))
  await wait(1200)

  await agentType(booking, '#from', 'Prague (PRG)')
  await agentType(booking, '#to', 'Lisbon (LIS)')
  await agentType(booking, '#date', 'Fri 14 Nov')
  await agentClick(booking, '#go')
  await wait(900)

  // Pop it out: the dot unfolds into the lights, and the green one opens a window.
  const dot = await scene.getByRole('button', { name: 'Preview window controls' }).boundingBox()
  await personTo(dot.x - 260, dot.y - 90, 36)
  await personTo(dot.x + dot.width / 2, dot.y + dot.height / 2, 22)
  await wait(650)
  await personClick(scene.getByRole('button', { name: 'Open in its own window' }))
  await wait(400)
  await windowAt({ height: 250, left: 818, top: 520, visible: true, width: 400 })
  await wait(1300)

  // Drag it bigger by its corner: the toolbar arrives, then the tabs. The
  // pointer follows the corner; the stage moves the window, so nothing on the
  // page under it is selected or clicked.
  await personTo(820, 522, 20)
  await windowAt({ height: 330, left: 690, top: 440, width: 528 })
  await personTo(692, 442, 30)
  await wait(500)
  await windowAt({ height: 520, left: 420, top: 252, width: 800 })
  await personTo(422, 254, 34)
  await wait(400)
  await personTo(560, 700, 30)

  // Ada checks the policy in a second tab, then books the flight it allows.
  const policy = await agentContext.newPage()
  await policy.goto(`${site}policy.html`)
  front = policy
  await streamFrom(policy)
  await wait(700)
  await agentPoint(policy, 'li:nth-child(1)')
  await wait(300)
  await agentPoint(policy, 'li:nth-child(3)')
  await wait(300)
  await booking.bringToFront()
  front = booking
  await streamFrom(booking)
  await wait(700)
  await agentClick(booking, '#f1 button')
  await wait(700)
  await agentType(booking, '#name', 'Lucy Novak')
  await agentType(booking, '#email', 'lucy@northwind.example')
  await agentClick(booking, '#bag')
  await working(false)
  await say('agent', 'Found it: the 07:05 direct, €84 with a cabin bag. Lucy’s details are in. Want to pick the seat before I pay?')
  await booking.evaluate(() => window.__agentMove(1180, 760))
  await wait(1000)

  // The person takes over, picks a seat on the real page, and hands back.
  const popout = scene.locator('.scene-window')
  await personClick(popout.getByRole('button', { name: 'Take control' }).first())
  await booking.evaluate(() => window.__agentHide(true))
  await popout.getByText('You have control').first().waitFor()
  await wait(600)
  const seat = await booking.locator('#seat-12A').boundingBox()
  const stage = await popout.locator('.fb-stage').boundingBox()
  const scale = Math.min(stage.width / 1280, stage.height / 800)
  const left = stage.x + (stage.width - 1280 * scale) / 2
  const top = stage.y + (stage.height - 800 * scale) / 2
  await personTo(left + (seat.x + seat.width / 2) * scale, top + (seat.y + seat.height / 2) * scale, 30)
  await scene.mouse.down()
  await wait(80)
  await scene.mouse.up()
  await wait(1200)
  await personClick(popout.getByRole('button', { name: 'Hand back to Ada' }).first())
  await booking.evaluate(() => window.__agentHide(false))
  await wait(500)
  await say('user', 'Window seat, please.')
  await wait(700)
  await working(true)
  await say('agent', 'Seat 12A it is. Paying now.')
  await wait(500)
  await agentClick(booking, '#pay')
  await wait(900)
  await working(false)
  await say('agent', 'Booked. Confirmation SKY-4C7Q is on its way to lucy@northwind.example.')
  await wait(2600)
} finally {
  clearInterval(replay)
  await sceneCdp.send('Page.stopScreencast').catch(() => undefined)
  await streaming?.stop()
  await writes
  await browser.close()
  await stopProcess(server)
}

// Frames arrive when the picture changes; each one is held until the next.
const list = frames.map((frame, index) => {
  const next = frames[index + 1]
  const duration = next ? Math.max(0.001, next.time - frame.time) : 0.5
  return `file '${frame.file}'\nduration ${duration.toFixed(4)}`
}).join('\n') + `\nfile '${frames.at(-1).file}'\n`
await writeFile(join(framesDir, 'frames.txt'), list)

const ffmpeg = (args) => {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}`)
}
const video = join(out, 'browser-pip.mp4')
ffmpeg([
  '-f', 'concat', '-safe', '0', '-i', join(framesDir, 'frames.txt'),
  '-vf', 'fps=30,scale=1600:1000:flags=lanczos,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', process.env.BROWSER_PIP_VIDEO_CRF ?? '22',
  '-movflags', '+faststart', '-an', video,
])
ffmpeg(['-ss', process.env.BROWSER_PIP_POSTER_AT ?? '24', '-i', video, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '86', join(out, 'browser-pip-poster.webp')])
console.log(`Recorded ${frames.length} frames into ${video}`)
