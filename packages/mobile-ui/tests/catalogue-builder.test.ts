import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { renderCatalogueHtml } from '../scripts/catalogue-html.mjs'
import { COMPLEX_FLOW_DOCS, scanCatalogue } from '../scripts/catalogue-scan.mjs'
import { validateCatalogue } from '../scripts/catalogue-validate.mjs'

const pkgRoot = resolve(fileURLToPath(import.meta.url), '../..')
const repoRoot = resolve(pkgRoot, '../..')
const buildScript = join(pkgRoot, 'scripts/build-catalogue.mjs')

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-ui-catalogue-test-'))
  try {
    fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('mobile-ui screenshot catalogue generator', () => {
  it('scans every component, complex flow and deterministic source + visual hashes', () => {
    const first = scanCatalogue(repoRoot, pkgRoot, {
      includeGitHistory: false,
      includeProductionUsages: false,
    })
    const second = scanCatalogue(repoRoot, pkgRoot, {
      includeGitHistory: false,
      includeProductionUsages: false,
    })

    assert.equal(first.schema, 2)
    assert.ok(first.components.length >= 90, 'expected at least 90 components')
    assert.ok(first.pages.length >= 20, 'expected at least 20 gallery pages')
    assert.ok(first.pages.some((p) => p.id === 'example-chat-actions'), 'missing example-chat-actions')
    assert.ok(first.pages.some((p) => p.id === 'example-overlay-states'), 'missing example-overlay-states')

    assert.deepEqual(first.rendererVisualHashes, second.rendererVisualHashes)
    for (const plat of ['ios', 'compose', 'rn'] as const) {
      assert.match(first.rendererVisualHashes[plat], /^[0-9a-f]{16}$/)
    }

    for (const exampleId of Object.keys(COMPLEX_FLOW_DOCS)) {
      assert.ok(
        first.pages.some((p) => p.id === exampleId && p.kind === 'example'),
        `missing documented complex flow ${exampleId}`,
      )
    }

    for (let i = 0; i < first.components.length; i += 1) {
      const a = first.components[i]
      const b = second.components[i]
      assert.ok(a && b)
      assert.equal(a.sourceHash, b.sourceHash)
      assert.equal(a.visualHash, b.visualHash)
      assert.match(a.sourceHash, /^[0-9a-f]{16}$/)
      assert.match(a.visualHash, /^[0-9a-f]{16}$/)
    }

    const messageRow = first.components.find((c) => c.id === 'NessieMessageRow')
    assert.ok(messageRow, 'expected NessieMessageRow in catalogue')
    assert.ok(messageRow.examples.includes('example-chat-actions'))
    assert.ok(messageRow.sources.swift.length > 0)
    assert.ok(messageRow.sources.compose.length > 0)
    assert.ok(messageRow.sources.reactNative.length > 0)
  })

  it('renders deterministic interactive HTML and escapes untrusted metadata', () => {
    const scanned = scanCatalogue(repoRoot, pkgRoot, {
      includeGitHistory: false,
      includeProductionUsages: false,
    })
    const sample = {
      ...scanned,
      components: scanned.components.map((c, idx) =>
        idx === 0
          ? { ...c, family: 'bad"><script>alert(1)</script>', use: 'Use </script><img src=x onerror=1>' }
          : c,
      ),
      screenshots: {
        'example-chat-actions': {
          ios: {
            phone: {
              light: {
                path: 'screenshots/ios/phone/example-chat-actions-light.webp',
                sha256: '0123456789abcdef',
                bytes: 1234,
                capturedVisualHash: scanned.rendererVisualHashes.ios,
                capturedAt: '2026-12-20',
                viewport: 'synthetic',
              },
            },
          },
        },
      },
    }
    const htmlA = renderCatalogueHtml(sample)
    const htmlB = renderCatalogueHtml(sample)

    assert.equal(htmlA, htmlB)
    assert.ok(htmlA.startsWith('<!doctype html>'))
    assert.ok(htmlA.includes('id="catalogue-data"'))
    assert.ok(htmlA.includes('example-chat-actions'))
    assert.ok(htmlA.includes('Complex Flows &amp; Uses'))
    assert.ok(htmlA.includes('Change Log &amp; Review'))
    assert.ok(!htmlA.includes('<script>alert(1)</script>'), 'raw <script> leaked into HTML')
    assert.ok(!htmlA.includes('</script><img'), 'unescaped </script> broke JSON script tag')
  })

  it('keeps platform capture provenance isolated and rejects stale, missing, corrupted or drifted files', () => {
    withTempDir((tmp) => {
      const docsDir = join(tmp, 'docs')
      const iosSrc = join(tmp, 'ios-shots')
      const composeSrc = join(tmp, 'compose-shots')
      mkdirSync(join(iosSrc, 'phone'), { recursive: true })
      mkdirSync(join(composeSrc, 'phone'), { recursive: true })
      writeFileSync(join(iosSrc, 'phone/foundations-light.png'), Buffer.from('fake-ios-png-bytes'))
      writeFileSync(join(composeSrc, 'phone/foundations-light.png'), Buffer.from('fake-compose-png-bytes'))

      // Step 1: ingest legacy iOS capture with an older hash.
      execFileSync(
        process.execPath,
        [buildScript, '--docs-dir', docsDir, '--no-optimize', '--ios-snapshots', iosSrc, '--ios-capture-hash', 'legacy1234567890'],
        { encoding: 'utf8' },
      )
      // Step 2: ingest fresh Compose capture only; iOS hash MUST remain legacy1234567890.
      execFileSync(
        process.execPath,
        [buildScript, '--docs-dir', docsDir, '--no-optimize', '--android-snapshots', composeSrc],
        { encoding: 'utf8' },
      )

      const scanned = scanCatalogue(repoRoot, pkgRoot, {
        includeGitHistory: false,
        includeProductionUsages: false,
      })
      assert.deepEqual(validateCatalogue(scanned, docsDir), [])

      const dataPath = join(docsDir, 'catalogue-data.json')
      const saved = JSON.parse(readFileSync(dataPath, 'utf8'))
      const iosShot = saved.screenshots.foundations.ios.phone.light
      const composeShot = saved.screenshots.foundations.compose.phone.light
      assert.equal(iosShot.capturedVisualHash, 'legacy1234567890')
      assert.equal(composeShot.capturedVisualHash, scanned.rendererVisualHashes.compose)

      // --require-complete must reject missing and stale captures.
      const completenessProblems = validateCatalogue(scanned, docsDir, { requireComplete: true })
      assert.ok(completenessProblems.some((p) => p.includes('Stale capture: ios/phone/foundations-light')))
      assert.ok(completenessProblems.some((p) => p.includes('Missing required capture:')))

      // Corrupting a screenshot file on disk must fail integrity check.
      const shotFile = join(docsDir, composeShot.path)
      const originalBytes = readFileSync(shotFile)
      writeFileSync(shotFile, Buffer.from('tampered-bytes'))
      assert.ok(
        validateCatalogue(scanned, docsDir).some((p) => p.includes('Screenshot integrity mismatch')),
        'expected integrity failure on tampered screenshot',
      )
      writeFileSync(shotFile, originalBytes)

      // Untracked orphan file in screenshots/ must fail validation.
      const orphan = join(docsDir, 'screenshots/compose/phone/orphan-light.png')
      writeFileSync(orphan, Buffer.from('orphan'))
      assert.ok(
        validateCatalogue(scanned, docsDir).some((p) => p.includes('Untracked screenshot')),
        'expected untracked screenshot failure',
      )
      rmSync(orphan)

      // Deleting a referenced screenshot file must fail validation.
      rmSync(shotFile)
      assert.ok(
        validateCatalogue(scanned, docsDir).some((p) => p.includes('Missing screenshot referenced')),
        'expected missing screenshot failure',
      )
      writeFileSync(shotFile, originalBytes)

      // Renderer visual hash drift (e.g. helper/gallery edit) must fail validation.
      const driftedRenderer = {
        ...scanned,
        rendererVisualHashes: { ...scanned.rendererVisualHashes, compose: '0000000000000000' },
      }
      assert.ok(
        validateCatalogue(driftedRenderer, docsDir).some((p) => p.includes('renderer visual hash for compose')),
        'expected renderer visual hash failure',
      )

      // Approval drift: approved component whose visualHash changed must fail validation.
      const firstComp = scanned.components[0]
      assert.ok(firstComp)
      const approvedCopy = JSON.parse(readFileSync(dataPath, 'utf8'))
      approvedCopy.components[0].status = 'approved'
      approvedCopy.components[0].approvedVisualHash = 'aaaa1111bbbb2222'
      writeFileSync(dataPath, JSON.stringify(approvedCopy, null, 2))
      const scannedApproved = {
        ...scanned,
        components: scanned.components.map((c, idx) => (idx === 0 ? { ...c, status: 'approved' } : c)),
      }
      assert.ok(
        validateCatalogue(scannedApproved, docsDir).some((p) => p.includes('marked approved, but visual inputs changed')),
        'expected approved visual drift failure',
      )

      // Deleted gallery page still present in catalogue-data.json must fail validation.
      const withoutFirstPage = { ...scanned, pages: scanned.pages.slice(1) }
      assert.ok(
        validateCatalogue(withoutFirstPage, docsDir).some((p) => p.includes('Deleted gallery page')),
        'expected deleted gallery page failure',
      )
    })
  })

  it('passes --check when docs/design-system/mobile-ui is present', () => {
    const htmlPath = join(repoRoot, 'docs/design-system/mobile-ui/index.html')
    if (!existsSync(htmlPath)) return
    const output = execFileSync(process.execPath, [buildScript, '--check'], {
      encoding: 'utf8',
    })
    assert.ok(output.includes('tracked and up to date'))
    assert.ok(readFileSync(htmlPath, 'utf8').includes('Nessie Mobile UI'))
  })
})
