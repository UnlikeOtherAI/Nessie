import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchBrowser } from '../navigation/lib/browser.mjs'

const root = process.env.HELP_HEADER_EVIDENCE_ROOT
if (!root) throw new Error('Set HELP_HEADER_EVIDENCE_ROOT outside the checkout')
const output = resolve(root, 'sheets')
await mkdir(output, { recursive: true })
const before = new Set(await readdir(resolve(root, 'before')))
const after = (await readdir(resolve(root, 'after'))).filter((name) => /^after-.*\.png$/.test(name))
const groups = new Map()
for (const name of after) {
  const match = /^after-(.*)-(1280|390)-(closed|overflow|open|chat|loading|refused|help|recovered|reply|closed-again|reopened)\.png$/.exec(name)
  if (!match) continue
  const key = `${match[1]}-${match[2]}`
  if (!groups.has(key)) groups.set(key, { screen: match[1], width: Number(match[2]), states: new Set() })
  groups.get(key).states.add(match[3])
}
const browser = await launchBrowser()
try {
  for (const [key, { screen, width, states }] of groups) {
    const cells = []
    for (const state of ['closed', 'overflow', 'open', 'loading', 'refused', 'help', 'recovered',
      'chat', 'reply', 'closed-again', 'reopened'].filter((state) => states.has(state))) {
      for (const phase of ['before', 'after']) {
        const name = `${phase}-${screen}-${width}-${state}.png`
        const available = phase === 'after' || before.has(name)
        const data = available ? (await readFile(resolve(root, phase, name))).toString('base64') : null
        cells.push(`<figure><figcaption>${phase === 'before' ? 'Before' : 'After'} · ${screen} · ${width}px · ${state}</figcaption>`
          + (data ? `<img src="data:image/png;base64,${data}">`
            : '<p>No matching prior doorway state. The Before closed view above shows the original screen.</p>') + '</figure>')
      }
    }
    const html = `<!doctype html><style>*{box-sizing:border-box}body{margin:0;background:#e6e9ef;display:grid;grid-template-columns:repeat(2,${width}px);gap:12px;padding:12px;font:16px system-ui}figure{margin:0;background:white}figcaption{height:44px;padding:12px;font-weight:700;color:#111}img{display:block;width:${width}px;height:900px}p{padding:24px}</style>${cells.join('')}`
    const file = resolve(output, `${key}.html`)
    await writeFile(file, html)
    const page = await browser.newPage({ viewport: { width: width * 2 + 36, height: 1000 } })
    await page.goto(pathToFileURL(file).href)
    await page.screenshot({ path: resolve(output, `${key}.jpg`), type: 'jpeg', quality: 82, fullPage: true })
    await page.close()
  }
} finally { await browser.close() }
console.log(`Rendered ${groups.size} labelled comparison sheets to ${output}`)
