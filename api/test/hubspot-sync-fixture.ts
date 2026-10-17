import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  HubSpotSyncConfig,
  HubSpotSyncGroup,
  HubSpotSyncSide,
} from '@nessie/schemas'
import type { SyncDependencies } from '../src/services/hubspot-sync/configuration.js'
import { defaultSyncConfig } from '../src/services/hubspot-sync/defaults.js'
import {
  HubSpotSyncError,
  isActivity,
  type SchemaField,
  type SyncProvider,
  type SyncRecord,
} from '../src/services/hubspot-sync/protocol.js'
import { resolveSyncScope } from '../src/services/hubspot-sync/scope.js'
import { withUoaRosterEnvironment } from './support/uoa-session-context-fixture.js'
import { seedCustomerProviderAuthority } from './comms-customer-import-authority-fixture.js'

export const ring = { activeVersion: 'test', keys: { test: 'isolated-hubspot-sync-test-root' } }
export const field = (key: string, type = 'text', extra: Partial<SchemaField> = {}): SchemaField => ({
  key,
  label: key,
  type,
  multi: false,
  required: false,
  writable: true,
  unique: false,
  options: [],
  ...extra,
})
export const record = (
  side: HubSpotSyncSide,
  id: string,
  values: Record<string, unknown>,
  label = 'Acme',
): SyncRecord => ({
  side,
  id,
  values,
  label,
  stamp: '1',
  visibility: 'team',
  redacted: [],
  raw: {},
})
export const providerFixture = (side: HubSpotSyncSide) => {
  const rows = new Map<HubSpotSyncGroup, Map<string, SyncRecord>>()
  const writes: Array<{ group: HubSpotSyncGroup; operation: string; values: Record<string, unknown> }> = []
  let beforeWrite: (() => Promise<void>) | undefined
  let loseNextCreate = false
  const table = (group: HubSpotSyncGroup) => {
    let map = rows.get(group)
    if (!map) {
      map = new Map()
      rows.set(group, map)
    }
    return map
  }
  const schema = (group: HubSpotSyncGroup) =>
    side === 'hubspot'
      ? [
          field('name', 'string'),
          field('hs_email_subject', 'string'),
          field('hs_email_text', 'string'),
          field('hs_timestamp', 'datetime'),
          field('hubspot_email_metadata', 'json'),
          ...(!isActivity(group) ? [field('nessie_deepcrm_id', 'string', { unique: true })] : []),
        ]
      : [
          field('name'),
          field('subject'),
          field('body', 'rich_text'),
          field('occurred_at', 'datetime'),
          field('hubspot_email_metadata', 'json'),
          field('kind', 'select'),
          field(isActivity(group) ? 'external_ref' : 'hubspot_sync_id', 'text', { unique: true }),
        ]
  const provider: SyncProvider = {
    side,
    schema: async (group) => schema(group),
    list: async (group, _fields, cursor) => {
      const records = [...table(group).values()]
      const from = Number(cursor ?? 0)
      return {
        records: structuredClone(records.slice(from, from + 25)),
        nextCursor: from + 25 < records.length ? String(from + 25) : null,
      }
    },
    get: async (group, id) => structuredClone(table(group).get(id) ?? null),
    search: async (group) => ({ records: structuredClone([...table(group).values()]), nextCursor: null }),
    find: async (group, property, value) => ({
      records: structuredClone(
        [...table(group).values()].filter((row) => {
          const stored = row.values[property]
          return Array.isArray(stored) ? stored.includes(value) : stored === value
        }),
      ),
      nextCursor: null,
    }),
    prepareReference: async () => {
      await beforeWrite?.()
    },
    create: async (group, values, reference, operationKey) => {
      await beforeWrite?.()
      writes.push({ group, operation: operationKey, values })
      const key =
        side === 'hubspot' ? 'nessie_deepcrm_id' : isActivity(group) ? 'external_ref' : 'hubspot_sync_id'
      const created = record(
        side,
        randomUUID(),
        { ...values, [key]: reference },
        String(values.name ?? values.subject ?? 'History'),
      )
      table(group).set(created.id, created)
      if (loseNextCreate) {
        loseNextCreate = false
        throw new HubSpotSyncError('HUBSPOT_DELIVERY_UNKNOWN')
      }
      return structuredClone(created)
    },
    update: async (group, current, values, operationKey) => {
      await beforeWrite?.()
      const stored = table(group).get(current.id)!
      if (stored.stamp !== current.stamp) throw new HubSpotSyncError('STALE_PREVIEW')
      writes.push({ group, operation: operationKey, values })
      const updated = {
        ...stored,
        values: { ...stored.values, ...values },
        stamp: String(Number(stored.stamp) + 1),
      }
      table(group).set(updated.id, updated)
      return structuredClone(updated)
    },
    associations: async (group) =>
      group === 'emails' ? [{ group: 'companies', id: side === 'hubspot' ? 'company-1' : companyId }] : [],
    link: async () => {
      await beforeWrite?.()
    },
  }
  const companyId = randomUUID()
  return {
    provider,
    rows,
    writes,
    table,
    companyId,
    fence: (check?: () => Promise<void>) => {
      beforeWrite = check
    },
    loseCreateResponse: () => {
      loseNextCreate = true
    },
  }
}
export const withSyncFixture = async (
  body: (fixture: Awaited<ReturnType<typeof seedSync>>) => Promise<void>,
) => withUoaRosterEnvironment(async () => {
  const fixture = await seedSync()
  try {
    await body(fixture)
  } finally {
    try { await fixture.authority.cleanup() } finally { await fixture.prisma.$disconnect() }
  }
})
const seedSync = async () => {
  const prisma = new PrismaClient()
  const authority = await seedCustomerProviderAuthority(prisma)
  try {
    const { organization, team, otherTeam } = authority
    const person = await authority.createPerson('admin', 'owner')
    const actor: AuthorizedActionContext = await authority.readActor(person.id)
    const hubspot = providerFixture('hubspot'),
      deepcrm = providerFixture('deepcrm')
    const deps: SyncDependencies = {
      prisma,
      encryptionKeyRing: ring,
      readTeamName: authority.readTeamName,
      deepCrm: { mcpUrl: 'https://deepcrm.example.test/mcp', identity: null },
      providers: async (_scope, check) => {
        hubspot.fence(check)
        deepcrm.fence(check)
        return { hubspot: hubspot.provider, deepcrm: deepcrm.provider }
      },
      probeConnection: async () => '12345',
    }
    const config: HubSpotSyncConfig = defaultSyncConfig()
    config.groups.companies = {
      direction: 'from_hubspot',
      fields: [{ hubspot: ['name'], deepcrm: 'name', codec: 'text', options: [] }],
    }
    const connection = await prisma.hubspotSyncConnection.create({
      data: {
        organizationId: organization.id,
        teamId: team.id,
        portalId: '12345',
        connectionRef: 'fixture-ref',
        config,
      },
    })
    const scope = await resolveSyncScope(prisma, actor, team.id)
    return { prisma, actor, team, otherTeam, organization, connection, scope, deps,
      hubspot, deepcrm, config, authority, person }
  } catch (error) {
    try { await authority.cleanup() } finally { await prisma.$disconnect() }
    throw error
  }
}
