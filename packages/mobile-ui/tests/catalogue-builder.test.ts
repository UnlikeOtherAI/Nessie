import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { renderCatalogueHtml } from '../scripts/catalogue-html.mjs'
import { COMPLEX_FLOW_DOCS, scanCatalogue } from '../scripts/catalogue-scan.mjs'

const pkgRoot = resolve(fileURLToPath(import.meta.url), '../..')
const repoRoot = resolve(pkgRoot, '../..')

describe('mobile-ui screenshot catalogue generator', () => {
  it('scans every component, complex flow and deterministic source hash', () => {
    const first = scanCatalogue(repoRoot, pkgRoot, {
      includeGitHistory: false,
      includeProductionUsages: false,
    })
    const second = scanCatalogue(repoRoot, pkgRoot, {
      includeGitHistory: false,
      includeProductionUsages: false,
    })

    assert.ok(first.components.length >= 90, 'expected at least 90 components')
    assert.ok(first.pages.length >= 20, 'expected at least 20 gallery pages')
    assert.ok(first.pages.some((p) => p.id === 'example-chat-actions'), 'missing example-chat-actions')
    assert.ok(first.pages.some((p) => p.id === 'example-overlay-states'), 'missing example-overlay-states')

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
      assert.match(a.sourceHash, /^[0-9a-f]{16}$/)
    }

    const messageRow = first.components.find((c) => c.id === 'NessieMessageRow')
    assert.ok(messageRow, 'expected NessieMessageRow in catalogue')
    assert.ok(messageRow.examples.includes('example-chat-actions'))
    assert.ok(messageRow.sources.swift.length > 0)
    assert.ok(messageRow.sources.compose.length > 0)
    assert.ok(messageRow.sources.reactNative.length > 0)
  })

  it('renders deterministic interactive HTML containing embedded catalogue JSON', () => {
    const scanned = scanCatalogue(repoRoot, pkgRoot, {
      includeGitHistory: false,
      includeProductionUsages: false,
    })
    const sample = {
      ...scanned,
      screenshots: {
        'example-chat-actions': {
          ios: { phone: { light: 'screenshots/ios/phone/example-chat-actions-light.webp' } },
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
  })

  it('passes --check when docs/design-system/mobile-ui is present', () => {
    const htmlPath = join(repoRoot, 'docs/design-system/mobile-ui/index.html')
    if (!existsSync(htmlPath)) return
    const output = execFileSync(process.execPath, [join(pkgRoot, 'scripts/build-catalogue.mjs'), '--check'], {
      encoding: 'utf8',
    })
    assert.ok(output.includes('tracked and up to date'))
    assert.ok(readFileSync(htmlPath, 'utf8').includes('Nessie Mobile UI'))
  })
})
