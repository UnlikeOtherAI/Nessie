import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../navigation/lib/config.mjs'

const require = createRequire(resolve(REPO_ROOT, 'api/package.json'))
const sharp = require('sharp')
const artifacts = process.env.FINANCE_EVIDENCE_DIR
if (!artifacts) throw new Error('Set FINANCE_EVIDENCE_DIR to the verified screenshot directory')
const output = resolve(homedir(), '.nessie', 'testing', 'finance-mock', 'evidence')
const manifest = JSON.parse(await readFile(resolve(REPO_ROOT, 'admin/src/components/features/finance/data/manifest.json'), 'utf8'))
const ids = Object.keys(manifest.titles)
const results = JSON.parse(await readFile(resolve(artifacts, 'results.json'), 'utf8'))
const focused = JSON.parse(await readFile(resolve(artifacts, 'focused-results.json'), 'utf8'))
const entry = JSON.parse(await readFile(resolve(artifacts, 'entry-final-results.json'), 'utf8'))
const base = JSON.parse(await readFile(resolve(artifacts, 'entry-base-results.json'), 'utf8'))
const bodyOnly = process.argv.includes('--body-only')
if (results.results.length !== ids.length * 2) throw new Error('A complete desktop/phone sweep is required')
await mkdir(output, { recursive: true })
const rows = []
const sheets = []
for (const width of [1280, 390]) {
  const phone = width === 390
  const prefix = phone ? 'p' : 'd'
  const columns = phone ? 4 : 2
  const tileWidth = phone ? 390 : 640
  const tileHeight = phone ? 900 : 450
  const caption = 30
  const states = [...ids, ...(phone ? ['receipt_help_open', 'upload_selected'] : ['upload_selected'])]
  for (let offset = 0; offset < states.length; offset += 8) {
    const batch = states.slice(offset, offset + 8)
    const name = `${prefix}${(offset / 8).toString(36)}`
    const file = `${name}.jpg`
    const composites = []
    for (const [index, id] of batch.entries()) {
      const left = (index % columns) * tileWidth
      const top = Math.floor(index / columns) * (tileHeight + caption)
      if (!bodyOnly) {
        composites.push({ input: await sharp(resolve(artifacts, `${id}-${width}.png`))
          .resize(tileWidth, tileHeight, { fit: 'fill' }).toBuffer(), left, top: top + caption })
        const title = `<svg width="${tileWidth}" height="${caption}"><rect width="100%" height="100%" fill="#eef2f7"/>`
          + `<text x="8" y="20" font-family="monospace" font-size="${phone ? 10 : 13}" fill="#111827">${id} · ${width}px</text></svg>`
        composites.push({ input: Buffer.from(title), left, top })
      }
      rows.push({ id, width, sheet: file, reference: name })
    }
    if (!bodyOnly) {
      await sharp({ create: { width: columns * tileWidth,
        height: Math.ceil(batch.length / columns) * (tileHeight + caption), channels: 3, background: '#fff' } })
        .composite(composites).jpeg({ quality: 80 }).toFile(resolve(output, file))
    }
    sheets.push({ name, file })
  }
}
const navigation = [{ id: 'main-navigation', width: 1280 }, { id: 'main-navigation', width: 390 },
  { id: 'native-clients', width: 390 }]
if (!bodyOnly) for (const row of navigation) for (const state of ['before', 'after']) {
  const file = `${row.id}-${row.width}-${state}`
  await sharp(resolve(artifacts, `${file}.png`)).jpeg({ quality: 85 }).toFile(resolve(output, `${file}.jpg`))
}
if (!bodyOnly) await writeFile(resolve(output, 'index.json'), JSON.stringify({ baseRevision: base.revision,
  priorFocusedSweeps: [{ revision: '5510b0c7d9c2b4acec1ae4358078be0618276f19', count: 22 }],
  fullSweep: { revision: results.revision, count: results.results.length }, focusedSweep: focused,
  navigation: entry, rows, journeys: results.journeys }, null, 2) + '\n')
const ref = process.env.FINANCE_EVIDENCE_REF
if (ref) {
  // Screenshots never enter the repository: run gh pr edit --body-file from `output`
  // with --attach for each file (50 per command) and gh rewrites these paths.
  const image = file => `./${file}`
  const body = [
    '## Summary', '',
    'Add Finance after Clients in Nessie, with all 547 desktop mock screens and 547 phone counterparts from the prototype. Forms, receipt decisions, invoice/payment examples, reconciliation, recovery states and agent conversations use fictional data and browser-local state. No financial backend, provider action, migration or agent execution is added.', '',
    'The imported screen copy remains in English with the user’s approval. Nessie navigation and mock-mode controls are translated into all seven UI languages. Real team changes, sign-out and reload clear mock edits.', '',
    '## Testing', '',
    `- Maxis / Windows 11, headless Chromium: all 1,094 layouts at \`${results.revision.slice(0, 10)}\`; 22 affected layouts at \`5510b0c7d9\` and ${focused.results.length} review/integration layouts at \`${focused.revision.slice(0, 10)}\`. Source images loaded; no horizontal page overflow or mock backend requests.`,
    '- 22 continuous desktop/phone journeys: Finance menu and Back; receipt edit/reset; team retirement; Help; file selection; receipt retry; archived account restore; invoice issue/payment; reconciliation; mock agent proposal and permission recovery.',
    `- Real desktop rail, browser phone bar and installed-shell Clients menu entry at \`${entry.revision.slice(0, 10)}\`.`,
    '- Admin unit suite and typecheck; source parity, translation, navigation, Markdown and layer checks.',
    '- Independent screenshot review covered all desktop sheets and phone sheets through pk before its provider failed. Calendar and stepper findings were fixed and rechecked; the remaining phone states have automated render coverage.',
    '- No real financial operations, provider connections, SSO login, native build or native install was tested.', '',
    '## Screenshots', '',
    `Base: \`${base.revision.slice(0, 10)}\`. Matching Nessie theme and viewport. Shell fixture reads use mock responses.`, '',
    '| Before | After |', '| --- | --- |',
    ...navigation.map(row => `|![${row.id} ${row.width} before](${image(`${row.id}-${row.width}-before.jpg`)})|![${row.id} ${row.width} after](${image(`${row.id}-${row.width}-after.jpg`)})|`), '',
    'Every Finance page/state is new; “New” means there is no prior in-app Finance equivalent. D = 1280 × 900; P = 390 × 900. Each embedded sheet labels its states. The real shared Finance menu, screen header and controls are rendered over mock data.', '',
    ...[1280, 390].flatMap(width => [
      `<details><summary>${width === 1280 ? 'Desktop' : 'Phone'} Finance states</summary>`, '',
      '| Before | After |', '| --- | --- |',
      ...rows.filter(row => row.width === width)
        .map(row => `|New|![${row.id} ${width === 390 ? 'P' : 'D'}][${row.reference}]|`), '', '</details>', '',
    ]),
    ...sheets.map(sheet => `[${sheet.name}]: ${image(sheet.file)}`), '',
  ].join('\n')
  if (body.length > 65000) throw new Error(`PR description exceeds its budget: ${body.length}`)
  const path = resolve(REPO_ROOT, '.task-temp/finance-pr-body.md')
  await writeFile(path, body)
  console.log(`PR description: ${body.length} characters at ${path}`)
}
console.log(`${rows.length} labelled states in ${sheets.length} embedded sheets`)
