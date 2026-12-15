// Full-page screenshots of website pages. Usage: node site-shots.mjs <outDir> <width> <path...>
import { launchBrowser } from '../navigation/lib/browser.mjs'

const [outDir, width, ...paths] = process.argv.slice(2)
const browser = await launchBrowser()
const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { height: 900, width: Number(width) } })
for (const path of paths) {
  const page = await context.newPage()
  page.on('pageerror', (e) => console.log('  [pageerror]', path, e.message))
  page.on('console', (m) => { if (m.type() === 'error') console.log('  [error]', path, m.text().slice(0, 200)) })
  const response = await page.goto(`http://127.0.0.1:5494${path}`, { timeout: 240000, waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  const name = `${width}-${path.replace(/[^a-z0-9]+/gi, '_')}`
  await page.screenshot({ fullPage: true, path: `${outDir}/${name}.png` })
  console.log(response?.status(), name, 'overflow', overflow, await page.title())
  await page.close()
}
await browser.close()
