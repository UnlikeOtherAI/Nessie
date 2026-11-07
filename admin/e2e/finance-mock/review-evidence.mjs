import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../navigation/lib/config.mjs'

const require = createRequire(resolve(REPO_ROOT, 'api/package.json'))
const sharp = require('sharp')
const artifacts = process.env.FINANCE_EVIDENCE_DIR
if (!artifacts) throw new Error('Set FINANCE_EVIDENCE_DIR to the adversarial-fix artifact directory')
const output = resolve(homedir(), '.nessie', 'testing', 'finance-mock', 'adversarial-evidence')
const read = async path => JSON.parse(await readFile(path, 'utf8'))
const manifest = await read(resolve(REPO_ROOT, 'admin/src/components/features/finance/data/manifest.json'))
const before = await read(resolve(artifacts, 'before/results.json'))
const after = await read(resolve(artifacts, 'after/results.json'))
const ids = Object.keys(manifest.titles)
if (before.results.length !== ids.length * 2 || after.results.length !== ids.length * 2) {
  throw new Error('Both complete 1,094-layout captures are required')
}
const bodyOnly = process.argv.includes('--body-only')
await mkdir(output, { recursive: true })
let rows
let sheets
if (bodyOnly) ({ rows, sheets } = await read(resolve(output, 'index.json')))
else {
  rows = []
  sheets = []
  const states = ids.flatMap(id => [1280, 390].map(width => ({ id, width,
    before: `before/${id}-${width}.png`, after: `after/${id}-${width}.png` })))
  states.push(...[1280, 390].map(width => ({ id: 'upload-selected', width,
    before: `before/upload_selected-${width}.png`, after: `after/upload_selected-${width}.png` })),
  { id: 'receipt-help-open', width: 390,
    before: 'before/receipt_help_open-390.png', after: 'after/receipt_help_open-390.png' })
  const variants = await read(resolve(artifacts, 'variants-after/variants-results.json'))
  states.push(...variants.results.map(state => ({ id: `${state.id}-${state.theme}`, width: state.width,
    before: `variants-before/${state.id}-${state.width}-${state.theme}.png`,
    after: `variants-after/${state.id}-${state.width}-${state.theme}.png` })))
  const original = resolve(artifacts, '../finance-adversarial-sol-20261107/durable-replay')
  for (const width of [1280, 390]) for (const flow of ['discard-after', 'clear-filters-after', 'retail-after']) {
    states.push({ id: `${flow}-flow`, width, before: resolve(original, `${flow}-${width}.png`),
      after: `sol-replay/${flow}-${width}.png`, beforeRevision: '56e48b2be8cc520b91bebb2fa3948aff9db75d83' })
  }
  states.push({ id: 'readonly-menu-flow', width: 1280, before: resolve(original, 'readonly-after-1280.png'),
    after: 'sol-replay/readonly-after-1280.png', beforeRevision: '56e48b2be8cc520b91bebb2fa3948aff9db75d83' },
  { id: 'phone-conversation-identity', width: 390,
    before: resolve(artifacts, '../finance-adversarial-opus-20261107/audit-repro/phone-agent-identity-follows-request-390.png'),
    after: 'opus-replay/phone-agent-identity-follows-request-390.png',
    beforeRevision: '56e48b2be8cc520b91bebb2fa3948aff9db75d83' },
  { id: 'shared-phone-menu-flow', width: 390, before: 'before/finance_menu-390.png',
    after: 'opus-replay/phone-finance-menu-uses-shared-root-390.png' })
  for (const width of [1280, 390, 768, 1024]) {
    const changed = []
    for (const state of states.filter(state => state.width === width)) {
      const left = await sharp(resolve(artifacts, state.before)).ensureAlpha().raw()
        .toBuffer({ resolveWithObject: true })
      const right = await sharp(resolve(artifacts, state.after)).ensureAlpha().raw()
        .toBuffer({ resolveWithObject: true })
      if (left.info.width !== right.info.width || left.info.height !== right.info.height
        || !left.data.equals(right.data)) {
        changed.push(state)
      }
    }
    const tileWidth = width === 390 ? 390 : width / 2
    const tileHeight = width === 390 ? 900 : 450
    const caption = 28
    for (let offset = 0; offset < changed.length; offset += 16) {
      const batch = changed.slice(offset, offset + 16)
      const prefix = { 390: 'p', 768: 't', 1024: 'u', 1280: 'd' }[width]
      const reference = `${prefix}${(offset / 16).toString(36)}`
      for (const side of ['before', 'after']) {
        const overlays = []
        for (const [index, state] of batch.entries()) {
          const left = index % 4 * tileWidth
          const top = Math.floor(index / 4) * (tileHeight + caption)
          const text = `${state.id} · ${width}px · ${side}`
          overlays.push({ input: Buffer.from(`<svg width="${tileWidth}" height="${caption}">`
            + '<rect width="100%" height="100%" fill="#eef2f7"/>'
            + `<text x="7" y="19" font-family="monospace" font-size="10" fill="#111827">${text}</text></svg>`),
          left, top })
          overlays.push({ input: await sharp(resolve(artifacts, state[side]))
            .resize(tileWidth, tileHeight, { fit: 'contain', position: 'top', background: '#fff' }).toBuffer(),
          left, top: top + caption })
          if (side === 'after') rows.push({ ...state, reference })
        }
        await sharp({ create: { width: tileWidth * 4, height: Math.ceil(batch.length / 4) * (tileHeight + caption),
          channels: 3, background: '#fff' } }).composite(overlays).jpeg({ quality: 82 })
          .toFile(resolve(output, `${reference}-${side}.jpg`))
      }
      sheets.push(reference)
    }
  }
  await writeFile(resolve(output, 'index.json'), JSON.stringify({
    beforeRevision: before.revision, afterRevision: after.revision, compared: states.length,
    rows, sheets, journeys: after.journeys,
  }, null, 2) + '\n')
}
const ref = process.env.FINANCE_EVIDENCE_REF
if (ref) {
  // Screenshots never enter the repository: run gh pr edit --body-file from `output`
  // with --attach for each file (50 per command) and gh rewrites these paths.
  const image = file => `./${file}`
  const body = [
    '## Summary', '',
    'Keep Retail and view-only Finance mocks in their authored scenarios. Back follows the applicable authored destination, completed invoice/payment steps no longer reopen, Discard restores the last saved local edit, and Clear resets the scoped filters.', '',
    'Phone agent handoffs explicitly set their agent/task, sent text appears in the mock conversation, titles wrap, error notices preserve severity, and the upload flow distinguishes local filenames from its sample outcome. The ordinary phone menu reuses Nessie navigation; every authored screen remains available in the review catalog. Mock controls are translated in all seven languages.', '',
    'Finance remains fictional and available to all signed-in teams under the approved greenfield scope. No financial backend or authority change is added. The unverified Finance telemetry category is removed.', '',
    'The Finance menu loads on entry to its section. This removes 330 KB from initial JavaScript and keeps the existing bundle budgets unchanged.', '',
    '## Testing', '',
    `- Maxis / Windows, headless Chromium: all 1,094 layouts at base \`${before.revision.slice(0, 10)}\` and final \`${after.revision.slice(0, 10)}\`; all 22 continuous desktop/phone journeys pass. No mock backend requests, broken source images or horizontal page overflow.`,
    '- Both adversarial replays pass 27 expectations each. Another 18 captures exercise tablet widths and Midnight theme. Source/node/image parity, strict wireframe validation, admin unit suite and typecheck, translation, navigation, Markdown, raw-string and layer checks pass.',
    '- Lazy-menu follow-up at `e2496e88cc`: all three desktop/phone/installed-shell entry fixture flows and both adversarial replays pass. Delaying the menu module shows its shared skeleton; releasing it reaches Overview. Local lint-gated production build passes at 4,519,857 initial raw bytes (budget 4,800,000).',
    '- Browser fixtures stub sign-in; no live SSO, native install, Site Agent execution, financial integration or database coverage is claimed.', '',
    '## Screenshots', '',
    'Matching themes and viewports: desktop 1280 × 900, phone 390 × 900, tablets 768/1024 × 900. Each sheet labels its source IDs and theme variants. Only pixel-different states are enumerated, one table row per state/device; the repeated sheet contains that row’s labelled state. Before is on the left, After on the right. The index records exact source revisions and the earlier reviewer captures used for interaction states.', '',
    '| Before | After |', '| --- | --- |',
    `| No equivalent loading state: the menu was eager (1280px). | ![Finance menu loading, desktop](${image('menu-loading-1280.png')}) |`,
    `| No equivalent loading state: the menu was eager (390px). | ![Finance menu loading, phone](${image('menu-loading-390.png')}) |`, '',
    ...[1280, 390, 768, 1024].flatMap(width => [
      `<details><summary>${width}px changed states</summary>`, '',
      '| Before | After |', '| --- | --- |',
      ...rows.filter(row => row.width === width).map((row, index) => {
        const label = `${width === 390 ? 'P' : 'D'}${index + 1}`
        return `|![${label}][b${row.reference}]|![${label}][a${row.reference}]|`
      }), '', '</details>', '',
    ]),
    ...sheets.flatMap(sheet => [`[b${sheet}]: ${image(`${sheet}-before.jpg`)}`,
      `[a${sheet}]: ${image(`${sheet}-after.jpg`)}`]), '',
  ].join('\n')
  if (body.length > 65000) throw new Error(`PR description too long: ${body.length}`)
  await writeFile(resolve(artifacts, 'pull-request.md'), body)
  console.log(`PR body: ${body.length} characters`)
}
console.log(`${rows.length} visibly changed states in ${sheets.length} Before/After sheet pairs`)
