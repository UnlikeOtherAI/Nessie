import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import './support/catalogs'
import '../src/pages/registry'
import { Pricing } from '../src/home/pricing'
import { InstallationPage } from '../src/pages/installation'
import { localizePath } from '../src/i18n/paths'
import { selfHostHref, repositoryUrl } from '../src/home/content'

const pricing = renderToStaticMarkup(<MemoryRouter><Pricing /></MemoryRouter>)
const guide = renderToStaticMarkup(<MemoryRouter><InstallationPage /></MemoryRouter>)

test('Cloud and self-hosting lead to different actions, with a stable localised setup link', () => {
  assert.ok(pricing.includes('Nessie Cloud'))
  assert.ok(pricing.includes('href="/contact"'))
  assert.ok(pricing.includes('href="/docs/installation#self-hosting"'))
  assert.equal(localizePath(selfHostHref, 'de'), '/de/dokumentation/installation#self-hosting')
  assert.ok(guide.includes('id="self-hosting"'))
  assert.ok(guide.includes('id="enterprise-hosting"'))
})

test('pricing and installation agree about eligibility, limits, licence and enquiry', () => {
  for (const html of [pricing, guide]) {
    assert.match(html, /personal use/)
    assert.match(html, /consolidated worldwide annual turnover of €10 million or less/)
    assert.match(html, /All features are included, with unlimited users and agents/)
    assert.match(html, /Above €10 million, you need a <a href="mailto:hello@nessie\.works\?subject=Nessie%20commercial%20licence">paid annual commercial licence<\/a>/)
    assert.match(html, /competing commercial product or service/)
    assert.match(html, /Apache 2.0 after two years/)
    assert.ok(html.includes(`href="${repositoryUrl}"`))
    assert.ok(html.includes(`href="${repositoryUrl}/blob/main/LICENSE"`))
  }
})

test('the README and the setup guide use the same checkout, launcher and readiness check', () => {
  const checkout = `git clone --recurse-submodules ${repositoryUrl}.git Nessie\ncd Nessie\nbash scripts/self-host.sh`
  for (const path of ['README.md', 'docs/self-hosting.md']) {
    const text = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
    assert.ok(text.includes(checkout), path)
  }
  assert.ok(guide.includes(checkout))
  assert.ok(guide.includes('http://localhost:5455/api/health/ready'))
  for (const requirement of ['Git', 'Bash', 'curl', 'Node.js 24', 'pnpm 10.22.0', 'Docker Compose v2']) {
    assert.ok(guide.includes(requirement), requirement)
  }
  assert.doesNotMatch(guide, /private (build dependencies|deep.agent)|package access/)
  assert.doesNotMatch(guide, /docker-compose\.prod\.yml up|\.env\.prod\.example|infrastructure\/terraform/)
})
