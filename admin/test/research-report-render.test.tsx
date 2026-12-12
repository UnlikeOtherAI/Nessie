import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { ResearchReportReader } from '../src/components/features/deep-water/ResearchReportReader'

const render = (markdown: string) => new JSDOM(renderToStaticMarkup(createElement(ResearchReportReader, { markdown })))
  .window.document

test('report rendering never loads remote images or active HTML and refuses unsafe navigation', () => {
  const doc = render([
    '# Report',
    '![Remote tracking image](https://tracker.example/pixel)',
    '<img src="https://tracker.example/raw" onerror="alert(1)">',
    '<script>alert(1)</script>',
    '[Script](javascript:alert%281%29)',
    '[Account](https://user:password@example.org)',
    '[Relative](/admin)',
    '[Valid](https://example.org/research)',
  ].join('\n\n'))
  assert.equal(doc.querySelector('img, script, iframe'), null)
  assert.deepEqual([...doc.querySelectorAll('a')].map((link) => link.getAttribute('href')), ['https://example.org/research'])
  assert.equal(doc.querySelector('a')?.getAttribute('rel'), 'noopener noreferrer')
  assert.equal(doc.querySelector('a')?.getAttribute('target'), '_blank')
})

test('citation controls preserve source identities without treating code or links as citations', () => {
  const doc = render([
    'Claim [7, #18]. `Code [21]` and [link [22]](https://example.org).',
    '- **Nested claim [30]**',
    '```text\n[31]\n```',
    '[7] First — https://example.org/first\n[18] Second — https://example.org/second',
  ].join('\n\n'))
  const numbers = [...doc.querySelectorAll('[data-source-number]')].map((button) => button.getAttribute('data-source-number'))
  assert.deepEqual(numbers, ['7', '18', '30', '7', '18'])
  assert.equal(doc.querySelector('button button'), null)
  assert.match(doc.querySelector('button')?.textContent ?? '', /2/)
})

test('literal report code uses the shared focusable scroll viewport without losing language or source text', () => {
  const source = 'const source = "https://example.org/' + 'evidence/'.repeat(40) + '[18]"'
  const doc = render('Inline `evidence [7]`.\n\n```typescript\n' + source + '\n```')
  const block = doc.querySelector('pre.admin-message-code-block')
  assert.equal(block?.getAttribute('tabindex'), '0')
  assert.equal(block?.querySelector('code')?.textContent, source + '\n')
  assert.ok(block?.querySelector('code.language-typescript.admin-message-code'))
  assert.equal(doc.querySelector('p code.admin-message-code')?.textContent, 'evidence [7]')
  assert.equal(doc.querySelector('[data-source-number]'), null)
})
