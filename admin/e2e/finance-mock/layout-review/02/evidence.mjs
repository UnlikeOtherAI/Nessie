import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

// Read-only source and screenshot inspection. Outputs stay outside Git.
const root = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '28ae7f94a73a8b2800e1033e348d0b7837ee99d8'
const require = createRequire(import.meta.url)
const sharp = require(require.resolve('sharp', { paths: [root + '/api'] }))
const base = 'D:/BuildArtifacts/nessie/finance-completeness-20261107'
const output = base + '/layout-review/02-receipt-review'
const assignments = JSON.parse(execFileSync('git', ['-C', root, 'show',
  revision + ':docs/testing/finance-mock/completeness-20261107/layout/assignments.json'], { encoding: 'utf8' }))
const ids = assignments.groups.find(group => group.id === '02').ids
fs.mkdirSync(output, { recursive: true })
if (['full-before', 'full-after'].includes(process.argv[2])) {
  const phase = process.argv[2].slice(5)
  const dir = base + '/layout/' + phase
  const files = fs.readdirSync(dir).filter(file => ids.some(id => file.startsWith(id + '-390-'))).sort()
  for (let index = 0; index < files.length; index += 4) {
    const group = files.slice(index, index + 4)
    const label = Buffer.from(`<svg width="1560" height="40"><rect width="1560" height="40" fill="white"/>
      ${group.map((file, lane) => `<text x="${lane * 390 + 6}" y="25" font-size="15">${file}</text>`).join('')}</svg>`)
    await sharp({ create: { width: 1560, height: 940, channels: 3, background: 'white' } })
      .composite([{ input: label, top: 0, left: 0 }, ...group.map((file, lane) => ({
        input: dir + '/' + file, top: 40, left: lane * 390,
      }))]).png({ compressionLevel: 1 }).toFile(output + '/' + phase + '-phones-' + (index / 4) + '.png')
    console.log(group.join(', '))
  }
  process.exit(0)
}
for (const id of ids) {
  const paths = [base + '/layout/before/' + id + '-1280-0.png',
    'D:/BuildArtifacts/nessie/finance-shared-help-20261107/after/' + id + '-390.png']
  const metadata = await Promise.all(paths.map(path => sharp(path).metadata()))
  const height = Math.max(...metadata.map(item => item.height))
  const label = Buffer.from(`<svg width="1690" height="40"><rect width="1690" height="40" fill="white"/>
    <text x="10" y="25" font-size="18">${id} | left: edfd 1280 segment 0 | right: 27f0678 390 first fold</text></svg>`)
  await sharp({ create: { width: 1690, height: height + 40, channels: 3, background: 'white' } })
    .composite([{ input: label, top: 0, left: 0 }, { input: paths[0], top: 40, left: 0 },
      { input: paths[1], top: 40, left: 1290 }])
    .png().toFile(output + '/' + id + '-initial-pair.png')
  console.log(id)
}
