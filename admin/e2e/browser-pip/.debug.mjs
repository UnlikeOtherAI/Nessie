import { launchBrowser } from '../navigation/lib/browser.mjs'

const url = process.argv[2]
const out = process.argv[3]
const width = Number(process.argv[4] ?? 1280)
const height = Number(process.argv[5] ?? 800)
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width, height } })
page.on('console', (message) => console.log('console', message.type(), message.text().slice(0, 400)))
page.on('pageerror', (error) => console.log('pageerror', error.message))
await page.goto(url)
await page.waitForTimeout(Number(process.argv[6] ?? 3000))
await page.screenshot({ path: out })
console.log(await page.evaluate(() => document.querySelector('.browser-pip')?.outerHTML.slice(0, 1500) ?? 'no .browser-pip'))
await browser.close()
