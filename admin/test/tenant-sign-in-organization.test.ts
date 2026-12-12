import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveTenantSignInOrganization } from '../src/lib/tenant-sign-in-organization.js'

const origin = 'https://app.nessie.works'
const target = 'https://acme.nessie.works/channels'
const entries = new Map<string, string>()
const location = { origin, search: '' }


test('tenant sign-in resolves the URL before launch, including the first click and stored OAuth return', async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { location,
  sessionStorage: { getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value) } } })
  const original = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = async (url, init) => {
    calls.push(String(url))
    assert.equal(new Headers(init?.headers).has('authorization'), false)
    return Response.json({ data: { kind: 'organisation', organisation: { externalOrgId: 'org-acme' } } })
  }
  try {
    location.search = `?return=${encodeURIComponent(target)}`
    assert.equal(await resolveTenantSignInOrganization(), 'org-acme')
    assert.equal(entries.get('nessie.tenant-return'), target)
    location.search = ''
    assert.equal(await resolveTenantSignInOrganization(), 'org-acme')
    assert.ok(calls.every(url => url.endsWith('/api/hosts/resolve?host=acme.nessie.works')))
    entries.clear()
    assert.equal(await resolveTenantSignInOrganization(), undefined)
    location.search = '?return=https%3A%2F%2Funknown.example.com%2F'
    globalThis.fetch = async () => Response.json({ data: { kind: null } })
    assert.equal(await resolveTenantSignInOrganization(), undefined)
    assert.equal(entries.size, 0)
    globalThis.fetch = async () => new Response('', { status: 503 })
    await assert.rejects(resolveTenantSignInOrganization())
  } finally {
    globalThis.fetch = original; entries.clear(); location.search = ''
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
