import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
const token = (await (await fetch(`${API_URL}/api/auth/dev-login`)).json()).data.token
const browser = await launchBrowser()
const width = Number(process.argv[3] ?? 1280)
const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, deviceScaleFactor: 1, hasTouch: width === 390 })
await context.addInitScript((t) => localStorage.setItem('nessie.admin.token', t), token)
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
await page.goto(`${ADMIN_URL}/${process.argv[2] ?? 'family/chat'}`)
await page.waitForTimeout(9000)
console.log(page.url())
await page.screenshot({ path: `${process.env.SP}/peek.png` })
console.log(errors.slice(0, 8).join('\n'))
await browser.close()
