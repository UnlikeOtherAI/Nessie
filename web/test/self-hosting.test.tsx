import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import { englishCopy } from './support/catalogs'
import { pages } from '../src/pages/registry'
import { LicencePage } from '../src/pages/licence'
import { installPrompt } from '../src/pages/install-prompt'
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

test('the installation guide is technical and links to the localised licence', () => {
  assert.ok(guide.includes('href="/licence"'))
  assert.equal(localizePath('/licence', 'de'), '/de/lizenz')
  assert.doesNotMatch(guide, /turnover|€|commercial licence|commercial%20licence|spend accounting|Apache 2\.0|blob\/main\/LICENSE/)
  assert.ok(pricing.includes('href="/licence"'))
  assert.ok(pricing.includes('href="/docs/installation#self-hosting"'))
  assert.ok(guide.includes(`href="${repositoryUrl}"`))
})

test('the licence page includes every clause from the distributed LICENSE and the commercial enquiry', () => {
  const source = readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8')
  const page = pages.find((entry) => entry.path === '/licence')
  assert.equal(page?.Component, LicencePage)
  assert.equal(page?.legal, true)
  const html = renderToStaticMarkup(<MemoryRouter><LicencePage source={source} /></MemoryRouter>)
  const text = html.split('id="licence-text">')[1]!.split('</section>')[0]!
    .replace(/<[^>]+>/g, ' ').replaceAll('&#x27;', "'").replaceAll('&quot;', '"')
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()
  assert.equal(normalize(text), normalize(source.replace(/^#+ /gm, '')))
  assert.ok(html.includes(`href="${repositoryUrl}/blob/main/LICENSE"`))
  for (const content of [pricing, page!.copy(englishCopy).summary + html]) {
    assert.match(content, /personal use/)
    assert.match(content, /consolidated worldwide annual turnover of €10 million or less/)
    assert.match(content, /All features are included, with unlimited users and agents/)
    assert.match(content, /mailto:hello@nessie\.works\?subject=Nessie%20commercial%20licence/)
    assert.match(content, /competing commercial product or service/)
    assert.match(content, /Apache 2.0 after two years/)
  }
})

test('the agent prompt joins the public sources, SSO, service origins and team path', () => {
  const prompt = installPrompt(englishCopy('installation').agent)
  assert.match(guide, /id="install-with-agent"/)
  assert.match(guide, /Copy prompt/)
  assert.ok(guide.split('id="domain-and-tls"')[1]?.includes('https://acme.example.com/design/channels'))
  for (const value of [
    `git clone --recurse-submodules ${repositoryUrl}.git Nessie`,
    'https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator.git',
    'NESSIE_MODE=selfHosted', 'NESSIE_TEAM_HOST_BASE_DOMAIN=example.com',
    'UOA_BASE_URL=https://auth.example.com', 'UOA_DOMAIN=api.example.com',
    'UOA_CONFIG_URL=https://api.example.com/api/auth/sso/config',
    'UOA_JWKS_URL=https://api.example.com/.well-known/jwks.json',
    'UOA_REDIRECT_URL=https://example.com/login', 'https://{org}.example.com/{team}/login',
    'https://acme.example.com/design/channels', 'https://api.example.com/api/health/ready',
    'https://auth.example.com/health', 'UOA_CLIENT_SECRET', 'NESSIE_TLS_CHECK_KEY',
    'https://auth.example.com/admin/auth/callback', 'NESSIE_STORAGE_BUCKET',
    'CONFIG_JWKS_URL=https://auth.example.com/.well-known/jwks.json',
    'POST /auth/register', 'POST /auth/verify-email', 'PKCE S256',
    'NESSIE_DEEPSIGNAL_MCP_ENABLED=false', 'worker/dist/index.js',
    'NESSIE_MODEL_API_KEY', 'http://ollama:11434/v1', 'NESSIE_EMBEDDING_MODEL',
    'Dockerfile.app', '--build-arg VITE_API_BASE_URL=https://api.example.com',
    englishCopy('installation').agent.access,
    'ENTERPRISE_SSO_CUSTODY_PROVIDER=local', 'ENTERPRISE_SSO_KEYRING',
    'POST https://auth.example.com/config/validate', 'public DNS + HTTPS',
    'infrastructure/docker/admin-nginx.conf', 'https://api.example.com wss://api.example.com',
  ]) assert.ok(prompt.includes(value), value)
  assert.doesNotMatch(prompt, /bash scripts\/self-host\.sh|UOA_CLIENT_SECRET=|nessie\.works/)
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
