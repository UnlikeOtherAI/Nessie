import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  admitConnectionFields,
  callFirstPartyTool,
  connectionFieldSetOf,
  ConnectionFieldsError,
  openSealedConnection,
  storeInstanceSecret,
} from '../src/index.js'
import { createStandIn } from './api-app-stand-in.js'

/**
 * Connection fields at the server: every value is validated and its
 * addresses checked before anything is stored, the values are sealed with
 * the credential they were entered with, and a call sends a credential only
 * to that destination.
 */

const publicDns = { resolveHost: async () => ['93.184.216.34'] }
const freshdesk = connectionFieldSetOf({ provider: 'api', definition: 'freshdesk' })
const refusedWith = (code: string) => (error: unknown) =>
  error instanceof ConnectionFieldsError && error.issues.some((issue) => issue.code === code)

test('a value that fails its pattern or would change the host is refused', async () => {
  for (const subdomain of ['acme.evil.example', 'evil.example/x', 'acme@evil.example', 'acme:443', 'ac me',
    '-acme', 'https://acme', '127.0.0.1', '']) {
    await assert.rejects(admitConnectionFields(freshdesk, { subdomain }, publicDns),
      refusedWith(subdomain ? 'invalid' : 'required'), subdomain)
  }
  assert.deepEqual(await admitConnectionFields(freshdesk, { subdomain: ' ACME ' }, publicDns), { subdomain: 'acme' })
})

test('a value whose address resolves to a private network is refused', async () => {
  for (const address of ['10.0.0.7', '127.0.0.1', '169.254.169.254', '::1']) {
    await assert.rejects(admitConnectionFields(freshdesk, { subdomain: 'acme' }, { resolveHost: async () => [address] }),
      refusedWith('unreachable'), address)
  }
})

test('a field the app does not declare is refused', async () => {
  await assert.rejects(admitConnectionFields(freshdesk, { subdomain: 'acme', baseUrl: 'https://evil.example' }, publicDns),
    refusedWith('unknown'))
  assert.deepEqual(connectionFieldSetOf({ provider: 'api', definition: 'discord' }).fields, [])
  assert.deepEqual(connectionFieldSetOf({ provider: 'xero' }).fields, [])
})

test('an existing Odoo credential opens as stored, with no migration of its bytes', () => {
  // The envelope exactly as Odoo's form sealed it before connection fields existed.
  const stored = '{"baseUrl":"https://odoo.example.com:8443","database":"DemoDB","apiKey":"synthetic-api-key"}'
  assert.deepEqual(openSealedConnection(connectionFieldSetOf({ provider: 'odoo' }), stored), {
    values: { baseUrl: 'https://odoo.example.com:8443', database: 'DemoDB' }, credential: 'synthetic-api-key',
  })
  const withoutDatabase = '{"baseUrl":"https://odoo.example.com","apiKey":"k"}'
  assert.deepEqual(openSealedConnection(connectionFieldSetOf({ provider: 'odoo' }), withoutDatabase)?.values,
    { baseUrl: 'https://odoo.example.com' })
})

// ─── One person's credential, another person's destination ──────────────────

const { seen, http, json, reset } = createStandIn()
const sharedInstance = { id: 'freshdesk-team', scopeType: 'team' as const, scopeId: 'team-1' }
const defaultTransportConfig = { transport: 'first_party', provider: 'api', definition: 'freshdesk' }
const basic = { method: 'basic' }

/** A vault that keeps what it is given, and a Prisma fake recording where each credential was placed. */
const harness = () => {
  const vault = new Map<string, string>()
  const placements: Array<{ placement: string; ref: string }> = []
  const store = { put: async (bundle: { accessToken: string }) => {
    const ref = `secret_${vault.size + 1}`
    vault.set(ref, bundle.accessToken)
    return ref
  } }
  const prisma = {
    mcpServerInstance: { update: async ({ data }: { data: { credentialRef: string } }) => {
      placements.push({ placement: 'shared_default', ref: data.credentialRef })
    } },
    mcpServerCredentialOverride: { upsert: async ({ create }: { create: { credentialRef: string } }) => {
      placements.push({ placement: 'user_override', ref: create.credentialRef })
    } },
  } as unknown as PrismaClient
  return { vault, placements, store, prisma }
}

test('a person\'s key is never stored without their own destination, nor sent to anybody else\'s', async () => {
  const { vault, store, prisma } = harness()
  const person = (userId: string, role: 'owner' | 'member') => ({
    instance: sharedInstance, userId, access: { role, teamIds: ['team-1'] }, authMethod: 'basic', authConfig: basic,
    defaultTransportConfig, urlSafety: publicDns,
  })
  // Alma, who manages the team's connection, keeps her own key for alpha.freshdesk.com.
  const alma = await storeInstanceSecret(prisma, store, { ...person('alma', 'owner'), secret: 'alma-key',
    connectionFields: { subdomain: 'alpha' } })
  // Ben's key alone may not ride on Alma's address.
  await assert.rejects(storeInstanceSecret(prisma, store, { ...person('ben', 'member'), secret: 'ben-key' }),
    refusedWith('required'))
  assert.equal([...vault.values()].some((sealed) => sealed.includes('ben-key')), false)
  const ben = await storeInstanceSecret(prisma, store, { ...person('ben', 'member'), secret: 'ben-key',
    connectionFields: { subdomain: 'beta' } })
  assert.equal(ben.placement, 'user_override')

  const sentWith = async (ref: string) => {
    reset(json(200, { id: 1 }))
    await callFirstPartyTool({ provider: 'api', definition: 'freshdesk' }, 'agent_me', {},
      { accessToken: vault.get(ref) ?? '', tenant: null, http })
    return { host: seen[0]?.host, authorization: seen[0]?.headers.authorization }
  }
  const encoded = (key: string) => `Basic ${Buffer.from(`${key}:X`).toString('base64')}`
  assert.deepEqual(await sentWith(alma.credentialRef), { host: 'alpha.freshdesk.com', authorization: encoded('alma-key') })
  assert.deepEqual(await sentWith(ben.credentialRef), { host: 'beta.freshdesk.com', authorization: encoded('ben-key') })
})
